import * as cp from 'child_process';
import * as path from 'path';

import { REPO_ROOT } from './files';

export const ADAPTER_JAR = path.join(REPO_ROOT, 'mjlsp', 'mjlsp.jar');
export const COMPILER_JAR = path.join(REPO_ROOT, 'MicroJava.jar');
export const STUB_JAR = path.join(REPO_ROOT, 'mjlsp', 'stub-compiler.jar');

/** Whether a `java` on the PATH starts. */
export function javaIsPresent(): boolean {
    const probe = cp.spawnSync('java', ['-version'], { stdio: 'ignore' });
    return !probe.error && probe.status === 0;
}
