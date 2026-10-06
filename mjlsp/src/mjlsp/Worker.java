package mjlsp;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Runs compiler requests off the read loop, one at a time, and reports the ones
 * that outstay their soft deadline. See docs/ARCHITECTURE.md "Adapter process model".
 * Single thread on purpose: Pipeline shares one loader and recorder, so traces
 * are only attributable while no second parse runs.
 */
final class Worker {

    /** Work to run off the read loop. May throw anything, including an Error. */
    interface Task {
        Object call() throws Throwable;
    }

    /** Where a finished task's outcome goes. Called on the worker thread. */
    interface Completion {
        void ok(Object result);

        void failed(Throwable failure);
    }

    /** Told once when a task outlives its deadline; the task keeps running. */
    interface DeadlineListener {
        void exceeded(String method, long elapsedMs, long deadlineMs);
    }

    private final ExecutorService tasks;
    private final ScheduledExecutorService deadlines;
    private final DeadlineListener listener;

    Worker(DeadlineListener listener) {
        this.listener = listener;
        this.tasks = Executors.newSingleThreadExecutor(daemonThreads("mjlsp-worker"));
        this.deadlines = Executors.newSingleThreadScheduledExecutor(
                daemonThreads("mjlsp-deadline"));
    }

    /** Queues a task behind whatever is running; {@code deadlineMs <= 0} schedules no report. */
    void submit(String method, long deadlineMs, Task task, Completion completion) {
        tasks.execute(() -> {
            long startedAt = System.nanoTime();
            ScheduledFuture<?> report = schedule(method, deadlineMs, startedAt);
            try {
                Object result = task.call();
                completion.ok(result);
            } catch (Throwable failure) {
                // Throwable: a StackOverflowError must answer the request, not kill the thread.
                completion.failed(failure);
            } finally {
                if (report != null) {
                    report.cancel(false);
                }
            }
        });
    }

    private ScheduledFuture<?> schedule(String method, long deadlineMs, long startedAt) {
        if (deadlineMs <= 0) {
            return null;
        }
        return deadlines.schedule(() -> {
            long elapsedMs = Math.round((System.nanoTime() - startedAt) / 1_000_000.0);
            listener.exceeded(method, elapsedMs, deadlineMs);
        }, deadlineMs, TimeUnit.MILLISECONDS);
    }

    /** Discards queued work without waiting; a hung task dies with the JVM (daemon threads). */
    void stop() {
        tasks.shutdownNow();
        deadlines.shutdownNow();
    }

    private static java.util.concurrent.ThreadFactory daemonThreads(String name) {
        return (runnable) -> {
            Thread thread = new Thread(runnable, name);
            thread.setDaemon(true);
            return thread;
        };
    }
}
