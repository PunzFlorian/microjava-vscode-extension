/** One reported error line, e.g. `-- line 6 col 21: undefinedVar not found`. */
export interface CompilerError {
    line: number;
    col: number;
    message: string;
}

interface CompilerOutput {
    errors: CompilerError[];
    /** The count from the `N errors.` summary line, absent if it was not printed. */
    reportedCount: number | undefined;
}

const ERROR_LINE = /^-- line (\d+) col (\d+): (.*)$/;
const SUMMARY_LINE = /^(\d+) errors?\.$/;

/** `ssw.mj.Compiler` exits 0 even on failure, so errors are parsed from stdout. */
export function parseCompilerOutput(stdout: string): CompilerOutput {
    const errors: CompilerError[] = [];
    let reportedCount: number | undefined;

    for (const rawLine of stdout.split(/\r?\n/)) {
        const error = ERROR_LINE.exec(rawLine);
        if (error) {
            errors.push({
                line: parseInt(error[1], 10),
                col: parseInt(error[2], 10),
                message: error[3].trim(),
            });
            continue;
        }

        const summary = SUMMARY_LINE.exec(rawLine.trim());
        if (summary) {
            reportedCount = parseInt(summary[1], 10);
        }
    }

    return { errors, reportedCount };
}

/**
 * Number of errors to report. The summary line is authoritative when present:
 * it also covers errors the line-based pattern did not match.
 */
export function errorCount(output: CompilerOutput): number {
    return output.reportedCount ?? output.errors.length;
}

/**
 * Why Run must not start, or null. A skeleton stub compiles: a stub Parser throws, and a stub
 * Code reports "No errors." and writes an empty `.obj` the VM calls corrupted. Not the row:
 * a class the reference jar stands in for does run.
 */
export function stubRefusal(unfinished: readonly string[] | undefined): string | null {
    if (!unfinished || unfinished.length === 0) {
        return null;
    }
    const names = unfinished.map((name) => name.replace('ssw.mj.impl.', ''));
    const one = names.length === 1;
    const list = one ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
    return (
        `Run needs your own ${list}: ${one ? 'it is' : 'they are'} still the course skeleton's` +
        ` stub${one ? '' : 's'}, so your compiler cannot produce a program yet.`
    );
}
