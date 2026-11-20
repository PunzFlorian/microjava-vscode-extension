import * as fs from 'fs';
import * as path from 'path';

import { AnalyzeResult } from '../../../adapter/protocol';

// out/test/unit/support/files.js -> the repository root.
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');
export const FIXTURES = path.join(REPO_ROOT, 'test-fixtures');

/** A recorded `mj/analyze` response - real compiler output, no JVM needed. */
export function golden(name: string): AnalyzeResult {
    return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'goldens', `${name}.json`), 'utf8')) as AnalyzeResult;
}

/** A file from `test-fixtures/`, as text. */
export function fixture(name: string): string {
    return fs.readFileSync(path.join(FIXTURES, name), 'utf8');
}

/** A `.mj` fixture, split into lines. */
export function fixtureLines(name: string): string[] {
    return fixture(`${name}.mj`).split(/\r?\n/);
}
