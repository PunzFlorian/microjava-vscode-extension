import * as assert from 'assert';
import * as path from 'path';
import { compilerJarCandidates, JAR_NAME } from '../../../client/compilerPath';

const WORKSPACE = path.join(path.sep, 'work', 'course');
const EXTENSION = path.join(path.sep, 'ext', 'microjava-support');

suite('compilerJarCandidates', () => {

  test('with nothing configured, the workspace is preferred over the extension', () => {
    const candidates = compilerJarCandidates({
      workspaceRoots: [WORKSPACE],
      extensionPath: EXTENSION
    });

    assert.deepStrictEqual(candidates, [
      path.join(WORKSPACE, JAR_NAME),
      path.join(EXTENSION, JAR_NAME)
    ]);
  });

  test('a configured jar wins over everything', () => {
    const configured = path.join(path.sep, 'elsewhere', 'MicroJava.jar');
    const candidates = compilerJarCandidates({
      configured,
      workspaceRoots: [WORKSPACE],
      extensionPath: EXTENSION
    });

    assert.strictEqual(candidates[0], configured);
  });

  test('a configured directory has the jar name appended', () => {
    const dir = path.join(path.sep, 'elsewhere', 'build');
    const candidates = compilerJarCandidates({ configured: dir });

    assert.deepStrictEqual(candidates, [path.join(dir, JAR_NAME)]);
  });

  test('a relative setting resolves against the workspace, not the cwd', () => {
    // An absolute path to one machine is not a useful thing to commit.
    const candidates = compilerJarCandidates({
      configured: path.join('tools', 'MicroJava.jar'),
      workspaceRoots: [WORKSPACE]
    });

    assert.strictEqual(candidates[0], path.join(WORKSPACE, 'tools', JAR_NAME));
  });

  test('a .JAR spelling is still recognised as a file', () => {
    const configured = path.join(path.sep, 'elsewhere', 'MICROJAVA.JAR');
    const candidates = compilerJarCandidates({ configured });

    assert.deepStrictEqual(candidates, [configured]);
  });

  test('blank and whitespace settings are ignored', () => {
    for (const configured of ['', '   ', undefined]) {
      const candidates = compilerJarCandidates({
        configured,
        workspaceRoots: [WORKSPACE]
      });
      assert.deepStrictEqual(candidates, [path.join(WORKSPACE, JAR_NAME)]);
    }
  });

  test('every workspace folder is searched, in order', () => {
    const second = path.join(path.sep, 'work', 'other');
    const candidates = compilerJarCandidates({ workspaceRoots: [WORKSPACE, second] });

    assert.deepStrictEqual(candidates, [
      path.join(WORKSPACE, JAR_NAME),
      path.join(second, JAR_NAME)
    ]);
  });

  test('a duplicate is listed once, so the error message does not repeat itself', () => {
    const candidates = compilerJarCandidates({
      configured: path.join(WORKSPACE, JAR_NAME),
      workspaceRoots: [WORKSPACE],
      extensionPath: EXTENSION
    });

    assert.deepStrictEqual(candidates, [
      path.join(WORKSPACE, JAR_NAME),
      path.join(EXTENSION, JAR_NAME)
    ]);
  });

  test('with no workspace open the extension directory is still tried', () => {
    const candidates = compilerJarCandidates({ extensionPath: EXTENSION });
    assert.deepStrictEqual(candidates, [path.join(EXTENSION, JAR_NAME)]);
  });
});
