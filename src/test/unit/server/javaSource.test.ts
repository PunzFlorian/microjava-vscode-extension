import * as assert from 'assert';
import * as path from 'path';
import { posix as posixPath } from 'path';

import { CrashFrame } from '../../../adapter/protocol';
import { classDirectoriesOf, findJavaSource, JavaSourceDeps, sourcePathOf } from '../../../server/javaSource';

/** A fake filesystem (posix paths) so the candidate order is what is tested. */
function filesystem(...present: string[]): JavaSourceDeps {
    const files = new Set(present);
    return {
        exists: (candidate) => files.has(candidate),
        join: (...segments) => posixPath.join(...segments),
        dirname: (candidate) => posixPath.dirname(candidate),
    };
}

function frame(overrides: Partial<CrashFrame> = {}): CrashFrame {
    return {
        className: 'ssw.mj.impl.Parser',
        methodName: 'Statement',
        fileName: 'Parser.java',
        line: 143,
        compiler: true,
        ...overrides,
    };
}

suite('finding the Java source a crash came from', () => {
    suite('which classpath entries are searched', () => {
        const isDirectory = (entry: string) => !entry.endsWith('.jar');

        test('a class directory is searched', () => {
            assert.deepStrictEqual(classDirectoriesOf('/home/me/mj/target/classes', isDirectory), [
                '/home/me/mj/target/classes',
            ]);
        });

        /**
         * The reference compiler is a jar and its source is not on the student's
         * disk, so searching from it can only fail - or worse, succeed against a
         * coincidentally-named file somewhere up the tree.
         */
        test('a jar is not', () => {
            assert.deepStrictEqual(classDirectoriesOf('/opt/MicroJava.jar', isDirectory), []);
        });

        test("the student's directory is kept and the reference jar behind it dropped", () => {
            const classpath = ['/home/me/mj/target/classes', '/opt/MicroJava.jar'].join(path.delimiter);
            assert.deepStrictEqual(classDirectoriesOf(classpath, isDirectory), ['/home/me/mj/target/classes']);
        });

        test('no compiler is no directories rather than a failure', () => {
            assert.deepStrictEqual(classDirectoriesOf(null, isDirectory), []);
        });
    });

    suite('the path within a source root', () => {
        test("is the package tree plus the frame's own file name", () => {
            assert.strictEqual(sourcePathOf(frame(), posixPath.join), 'ssw/mj/impl/Parser.java');
        });

        /**
         * A nested or anonymous class lives in its outer class's file, and the
         * frame already says which - so the file name is used rather than the
         * class name, which would look for `Parser$1.java`.
         */
        test("follows a nested class back to its outer class's file", () => {
            assert.strictEqual(
                sourcePathOf(frame({ className: 'ssw.mj.impl.Parser$1' }), posixPath.join),
                'ssw/mj/impl/Parser.java',
            );
        });

        test('is the bare file name in the default package', () => {
            assert.strictEqual(sourcePathOf(frame({ className: 'Parser' }), posixPath.join), 'Parser.java');
        });

        test('is nothing when the frame carries no file - a synthetic or lambda frame', () => {
            assert.strictEqual(sourcePathOf(frame({ fileName: null }), posixPath.join), null);
        });
    });

    suite('the search', () => {
        test('finds a Maven layout two levels up from target/classes', () => {
            const found = findJavaSource(
                frame(),
                ['/home/me/mj/target/classes'],
                filesystem('/home/me/mj/src/main/java/ssw/mj/impl/Parser.java'),
            );
            assert.strictEqual(found, '/home/me/mj/src/main/java/ssw/mj/impl/Parser.java');
        });

        test('finds an IntelliJ layout three levels up from out/production', () => {
            const found = findJavaSource(
                frame(),
                ['/home/me/mj/out/production/mj'],
                filesystem('/home/me/mj/src/ssw/mj/impl/Parser.java'),
            );
            assert.strictEqual(found, '/home/me/mj/src/ssw/mj/impl/Parser.java');
        });

        test('finds sources compiled in place, where the package tree is its own root', () => {
            const found = findJavaSource(
                frame(),
                ['/home/me/mj/classes'],
                filesystem('/home/me/mj/classes/ssw/mj/impl/Parser.java'),
            );
            assert.strictEqual(found, '/home/me/mj/classes/ssw/mj/impl/Parser.java');
        });

        /**
         * Maven's layout is tried before a bare `src`, because `target/classes`
         * is what the handout most likely ships - and a project that has both
         * must not be sent to the one that is not being built.
         */
        test('prefers src/main/java over src at the same level', () => {
            const found = findJavaSource(
                frame(),
                ['/home/me/mj/target/classes'],
                filesystem(
                    '/home/me/mj/src/ssw/mj/impl/Parser.java',
                    '/home/me/mj/src/main/java/ssw/mj/impl/Parser.java',
                ),
            );
            assert.strictEqual(found, '/home/me/mj/src/main/java/ssw/mj/impl/Parser.java');
        });

        test('prefers a nearer ancestor to a further one', () => {
            const found = findJavaSource(
                frame(),
                ['/home/me/mj/target/classes'],
                filesystem(
                    '/home/me/src/main/java/ssw/mj/impl/Parser.java',
                    '/home/me/mj/src/main/java/ssw/mj/impl/Parser.java',
                ),
            );
            assert.strictEqual(found, '/home/me/mj/src/main/java/ssw/mj/impl/Parser.java');
        });

        test('tries each class directory in turn', () => {
            const found = findJavaSource(
                frame(),
                ['/home/me/empty/classes', '/home/me/mj/target/classes'],
                filesystem('/home/me/mj/src/main/java/ssw/mj/impl/Parser.java'),
            );
            assert.strictEqual(found, '/home/me/mj/src/main/java/ssw/mj/impl/Parser.java');
        });

        /**
         * The reference compiler's source is not on the student's disk. Answering
         * null is what keeps a link from being offered into a file that is not
         * there.
         */
        test('finds nothing when the source is not on disk', () => {
            assert.strictEqual(findJavaSource(frame(), ['/home/me/mj/target/classes'], filesystem()), null);
        });

        test('finds nothing with no class directories - a jar contributes none', () => {
            assert.strictEqual(
                findJavaSource(frame(), [], filesystem('/home/me/mj/src/main/java/ssw/mj/impl/Parser.java')),
                null,
            );
        });

        /**
         * Without a bound the walk climbs out of the project and starts guessing
         * at the filesystem root, where a coincidental `src/main/java` would send
         * the student somewhere unrelated.
         */
        test('stops climbing rather than walking to the filesystem root', () => {
            const found = findJavaSource(
                frame(),
                ['/a/b/c/d/e/f/classes'],
                filesystem('/src/main/java/ssw/mj/impl/Parser.java'),
            );
            assert.strictEqual(found, null);
        });
    });
});
