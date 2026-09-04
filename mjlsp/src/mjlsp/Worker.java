package mjlsp;

import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Runs the requests that touch the compiler off the read loop, one at a time,
 * and reports the ones that outstay their deadline.
 *
 * Why this exists at all: {@code parse()} runs a student's parser, which can
 * loop forever, and until M3 that ran on the thread reading stdin. One
 * non-terminating program therefore froze the whole adapter - no further
 * request could be read, not even {@code mj/shutdown}, so the client had
 * nothing to distinguish "slow" from "hung" and no way to end it politely.
 *
 * Two deliberate properties:
 *
 * <ul>
 * <li><b>Both threads are daemons.</b> A hung task cannot be aborted - Java has
 *     no way to stop a thread that is not cooperating, and interrupting a tight
 *     loop that never blocks does nothing. Making them daemons means the JVM
 *     still exits once the read loop returns, so {@code mj/shutdown} works
 *     <em>during</em> a hang. The client's hard kill stays the backstop, for the
 *     cases this cannot reach (a task stuck in a native call, or a JVM that
 *     never gets as far as returning from main).</li>
 * <li><b>One worker thread, so requests stay serialised.</b> Not a throughput
 *     compromise: {@link Pipeline} shares one class loader and one injected
 *     recorder, and a trace can only be attributed to the parse that produced
 *     it if no second parse is running.</li>
 * </ul>
 *
 * The deadline is <b>soft and advisory</b>. It fires a report and nothing else;
 * the task keeps running, and its result is still delivered if it ever
 * finishes. Killing is the client's decision, because only the client knows
 * whether the answer is still wanted.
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

    /**
     * Told when a task outlives its deadline, once per task.
     *
     * The task is still running when this fires, and will keep running. This is
     * the adapter admitting it cannot help; ending it is up to the client.
     */
    interface DeadlineListener {
        void exceeded(String method, long elapsedMs, long deadlineMs);
    }

    private final ThreadPoolExecutor tasks;
    private final ScheduledExecutorService deadlines;
    private final DeadlineListener listener;

    Worker(DeadlineListener listener) {
        this.listener = listener;
        this.tasks = new ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS,
                new LinkedBlockingQueue<>(), daemonThreads("mjlsp-worker"));
        this.deadlines = Executors.newSingleThreadScheduledExecutor(
                daemonThreads("mjlsp-deadline"));
    }

    /**
     * Queues a task behind whatever is already running.
     *
     * A {@code deadlineMs} of zero or less means no report is scheduled, which
     * is what a client that does its own timing asks for.
     */
    void submit(String method, long deadlineMs, Task task, Completion completion) {
        tasks.execute(() -> {
            long startedAt = System.nanoTime();
            ScheduledFuture<?> report = schedule(method, deadlineMs, startedAt);
            try {
                Object result = task.call();
                completion.ok(result);
            } catch (Throwable failure) {
                // Deliberately Throwable, for the same reason the dispatch loop
                // catches it: a StackOverflowError out of the compiler must
                // answer the request rather than kill the daemon.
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

    /**
     * Stops accepting work and discards what is queued.
     *
     * It does not wait: a hung task would make waiting the same freeze this
     * class exists to remove. Both pools are daemons, so an unfinished task
     * dies with the JVM.
     */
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
