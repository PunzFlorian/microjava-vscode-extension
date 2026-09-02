/** One reported error line, e.g. `-- line 6 col 21: undefinedVar not found`. */
export interface CompilerError {
  line: number;
  col: number;
  message: string;
}

export interface CompilerOutput {
  errors: CompilerError[];
  /** The count from the `N errors.` summary line, absent if it was not printed. */
  reportedCount: number | undefined;
}

const ERROR_LINE = /^-- line (\d+) col (\d+): (.*)$/;
const SUMMARY_LINE = /^(\d+) errors?\.$/;

/**
 * `ssw.mj.Compiler` exits 0 even when compilation fails and writes its errors to
 * stdout, so the exit code carries no information about success. The error lines
 * and the final summary line have to be parsed out of stdout instead.
 */
export function parseCompilerOutput(stdout: string): CompilerOutput {
  const errors: CompilerError[] = [];
  let reportedCount: number | undefined;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const error = ERROR_LINE.exec(rawLine);
    if (error) {
      errors.push({
        line: parseInt(error[1], 10),
        col: parseInt(error[2], 10),
        message: error[3].trim()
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
