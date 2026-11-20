import * as assert from 'assert';
import { joinEntries, primaryOf, splitEntries } from '../../../adapter/protocol';

const DELIMITER = process.platform === 'win32' ? ';' : ':';

suite('compiler classpath', () => {
    test('entries round-trip in the order they were given', () => {
        const entries = ['/home/me/mj/target/classes', '/opt/MicroJava.jar'];
        assert.deepStrictEqual(splitEntries(joinEntries(entries)), entries);
    });

    test('the joined form is what java -cp expects', () => {
        assert.strictEqual(joinEntries(['a', 'b']), `a${DELIMITER}b`);
    });

    test('the primary entry is the one the student pointed at', () => {
        // Everything user-facing names this: the reference jar behind it is
        // plumbing, and a status bar reading both teaches nobody anything.
        assert.strictEqual(primaryOf(joinEntries(['/mine/classes', '/opt/MicroJava.jar'])), '/mine/classes');
    });

    test('a single entry is its own primary', () => {
        assert.strictEqual(primaryOf('/opt/MicroJava.jar'), '/opt/MicroJava.jar');
    });

    test('empty entries are dropped rather than becoming empty classpath elements', () => {
        // An empty element means "the current directory" to java, which would put
        // whatever the server happens to be running in on the compiler's classpath.
        assert.strictEqual(joinEntries(['a', '', 'b']), `a${DELIMITER}b`);
        assert.deepStrictEqual(splitEntries(`a${DELIMITER}${DELIMITER}b`), ['a', 'b']);
    });

    test('two different entry lists are two different strings, so two processes', () => {
        // The supervisor keys one JVM per compiler by this string; javassist's
        // ClassPool is a static singleton, so sharing one would silently share
        // instrumented bytecode.
        assert.notStrictEqual(joinEntries(['a', 'b']), joinEntries(['b', 'a']));
    });
});
