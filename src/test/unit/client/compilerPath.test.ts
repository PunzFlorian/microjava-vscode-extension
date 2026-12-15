import * as assert from 'assert';
import * as path from 'path';
import {
    compilerCandidates,
    compilerClasspath,
    compilerSearchWatchTargets,
    compilerWatchKey,
    compilerWatchTargets,
    findCompiler,
    JAR_NAME,
} from '../../../client/compilerPath';

const WORKSPACE = path.join(path.sep, 'work', 'course');
const EXTENSION = path.join(path.sep, 'ext', 'microjava-support');
const MAVEN = path.join('target', 'classes');

/** What Maven leaves under a root, which is now always searched before a jar. */
function mavenOutput(root: string): string {
    return path.join(root, MAVEN);
}

suite('findCompiler', () => {
    const bundled = path.join(EXTENSION, JAR_NAME);
    const exists = (candidate: string) => candidate === bundled || candidate === mavenOutput(WORKSPACE);

    test('a configured path with nothing there is reported, not fallen through (#42)', () => {
        const configured = path.join(path.sep, 'typo', 'MicroJva.jar');
        assert.deepStrictEqual(
            findCompiler({ configured, workspaceRoots: [WORKSPACE], extensionPath: EXTENSION, exists }),
            { searched: [configured], configuredMissing: true },
        );
    });

    test('a configured path that exists is used; with none set, the search goes on as before', () => {
        const configured = path.join(path.sep, 'mine', 'out');
        const found = findCompiler({
            configured,
            workspaceRoots: [WORKSPACE],
            extensionPath: EXTENSION,
            exists: (candidate) => candidate === configured || exists(candidate),
        });
        assert.strictEqual('found' in found ? found.found : null, configured);

        const searched = findCompiler({ workspaceRoots: [WORKSPACE], extensionPath: EXTENSION, exists });
        assert.strictEqual('found' in searched ? searched.found : null, mavenOutput(WORKSPACE));
        assert.deepStrictEqual(findCompiler({ workspaceRoots: [WORKSPACE] }), {
            searched: [mavenOutput(WORKSPACE), path.join(WORKSPACE, JAR_NAME)],
        });
    });

    test('${workspaceFolder} is expanded, which VS Code does not do in settings', () => {
        const candidates = compilerCandidates({
            configured: '${workspaceFolder}/target/classes',
            workspaceRoots: [WORKSPACE],
        });
        assert.deepStrictEqual(candidates.slice(0, 2), [
            path.join(WORKSPACE, MAVEN, JAR_NAME),
            path.join(WORKSPACE, MAVEN),
        ]);
    });
});

suite('compilerCandidates', () => {
    test('with nothing configured, the workspace is preferred over the extension', () => {
        const candidates = compilerCandidates({
            workspaceRoots: [WORKSPACE],
            extensionPath: EXTENSION,
        });

        assert.deepStrictEqual(candidates, [
            mavenOutput(WORKSPACE),
            path.join(WORKSPACE, JAR_NAME),
            path.join(EXTENSION, JAR_NAME),
        ]);
    });

    test('a configured jar wins over everything', () => {
        const configured = path.join(path.sep, 'elsewhere', 'MicroJava.jar');
        const candidates = compilerCandidates({
            configured,
            workspaceRoots: [WORKSPACE],
            extensionPath: EXTENSION,
        });

        assert.strictEqual(candidates[0], configured);
    });

    test('a configured directory is offered as a jar folder and as class output', () => {
        // A directory may be the jar's folder or the class output; both offered, jar first.
        const dir = path.join(path.sep, 'elsewhere', 'build');
        const candidates = compilerCandidates({ configured: dir });

        assert.deepStrictEqual(candidates, [path.join(dir, JAR_NAME), dir]);
    });

    test('a relative setting resolves against the workspace, not the cwd', () => {
        // An absolute path to one machine is not a useful thing to commit.
        const candidates = compilerCandidates({
            configured: path.join('tools', 'MicroJava.jar'),
            workspaceRoots: [WORKSPACE],
        });

        assert.strictEqual(candidates[0], path.join(WORKSPACE, 'tools', JAR_NAME));
    });

    test('a .JAR spelling is still recognised as a file', () => {
        const configured = path.join(path.sep, 'elsewhere', 'MICROJAVA.JAR');
        const candidates = compilerCandidates({ configured });

        assert.deepStrictEqual(candidates, [configured]);
    });

    test('blank and whitespace settings are ignored', () => {
        for (const configured of ['', '   ', undefined]) {
            const candidates = compilerCandidates({
                configured,
                workspaceRoots: [WORKSPACE],
            });
            assert.deepStrictEqual(candidates, [mavenOutput(WORKSPACE), path.join(WORKSPACE, JAR_NAME)]);
        }
    });

    test('every workspace folder is searched, in order', () => {
        const second = path.join(path.sep, 'work', 'other');
        const candidates = compilerCandidates({ workspaceRoots: [WORKSPACE, second] });

        assert.deepStrictEqual(candidates, [
            mavenOutput(WORKSPACE),
            mavenOutput(second),
            path.join(WORKSPACE, JAR_NAME),
            path.join(second, JAR_NAME),
        ]);
    });

    test('a duplicate is listed once, so the error message does not repeat itself', () => {
        const candidates = compilerCandidates({
            configured: path.join(WORKSPACE, JAR_NAME),
            workspaceRoots: [WORKSPACE],
            extensionPath: EXTENSION,
        });

        assert.deepStrictEqual(candidates, [
            path.join(WORKSPACE, JAR_NAME),
            mavenOutput(WORKSPACE),
            path.join(EXTENSION, JAR_NAME),
        ]);
    });

    test('with no workspace open the extension directory is still tried', () => {
        const candidates = compilerCandidates({ extensionPath: EXTENSION });
        assert.deepStrictEqual(candidates, [path.join(EXTENSION, JAR_NAME)]);
    });

    // --- a student's own compiler is a directory of class files -----

    test("the student's own class output is preferred over the reference jar", () => {
        // Analysing the reference while the student thinks it's their work is what this prevents.
        const candidates = compilerCandidates({
            workspaceRoots: [WORKSPACE],
            extensionPath: EXTENSION,
        });

        assert.ok(
            candidates.indexOf(mavenOutput(WORKSPACE)) < candidates.indexOf(path.join(WORKSPACE, JAR_NAME)),
            'target/classes must come before MicroJava.jar',
        );
    });

    test('IntelliJ module directories are listed, not guessed', () => {
        // The directory is named after the module, so it cannot be predicted.
        const production = path.join(WORKSPACE, 'out', 'production');
        const candidates = compilerCandidates({
            workspaceRoots: [WORKSPACE],
            readDirectory: (directory) => (directory === production ? ['MicroJava', 'other'] : []),
        });

        assert.deepStrictEqual(candidates, [
            mavenOutput(WORKSPACE),
            path.join(production, 'MicroJava'),
            path.join(production, 'other'),
            path.join(WORKSPACE, JAR_NAME),
        ]);
    });

    test('a project holding the edited file is searched even outside the workspace', () => {
        // Whether the `.mj` files live inside the Maven project is the student's
        // choice, not ours, so both are searched rather than one being required.
        const project = path.join(path.sep, 'home', 'student', 'mj');
        const candidates = compilerCandidates({
            activeFile: path.join(project, 'programs', 'Test.mj'),
            exists: (candidate) => candidate === path.join(project, 'pom.xml'),
        });

        assert.deepStrictEqual(candidates, [mavenOutput(project)]);
    });

    test('the nearest project wins when they are nested', () => {
        const outer = path.join(path.sep, 'home', 'student');
        const inner = path.join(outer, 'mj');
        const candidates = compilerCandidates({
            activeFile: path.join(inner, 'src', 'Test.mj'),
            exists: (candidate) =>
                candidate === path.join(inner, 'pom.xml') || candidate === path.join(outer, 'pom.xml'),
        });

        assert.deepStrictEqual(candidates, [mavenOutput(inner), mavenOutput(outer)]);
    });

    test('the walk up stops at the workspace folder', () => {
        // A stray `target` above the whole workspace must not pull the search out
        // of the project the student is working in.
        const above = path.join(path.sep, 'work');
        const candidates = compilerCandidates({
            workspaceRoots: [WORKSPACE],
            activeFile: path.join(WORKSPACE, 'programs', 'Test.mj'),
            exists: (candidate) => candidate === path.join(above, 'target'),
        });

        assert.ok(
            !candidates.includes(mavenOutput(above)),
            `the search escaped the workspace: ${candidates.join(', ')}`,
        );
    });

    test('a gradle project is recognised too', () => {
        const project = path.join(path.sep, 'home', 'student', 'mj');
        const candidates = compilerCandidates({
            activeFile: path.join(project, 'Test.mj'),
            exists: (candidate) => candidate === path.join(project, 'build.gradle.kts'),
        });

        assert.deepStrictEqual(candidates, [mavenOutput(project)]);
    });

    test('with no active file nothing is walked, and nothing throws', () => {
        const candidates = compilerCandidates({ workspaceRoots: [WORKSPACE] });
        assert.deepStrictEqual(candidates, [mavenOutput(WORKSPACE), path.join(WORKSPACE, JAR_NAME)]);
    });

    test('two projects as two workspace folders: the edited file picks its own', () => {
        // Found by the acceptance run: the folders were searched before the walk
        // up, so the first folder's `target/classes` answered for a file in the
        // second, and the status bar never followed the editor.
        const first = path.join(path.sep, 'work', 'projA');
        const second = path.join(path.sep, 'work', 'projB');
        const candidates = compilerCandidates({
            workspaceRoots: [first, second],
            activeFile: path.join(second, 'Test.mj'),
            exists: (candidate) =>
                candidate === path.join(first, 'pom.xml') || candidate === path.join(second, 'pom.xml'),
        });

        assert.deepStrictEqual(candidates, [
            mavenOutput(second),
            mavenOutput(first),
            path.join(second, JAR_NAME),
            path.join(first, JAR_NAME),
        ]);
    });

    test('the folder holding the edited file goes first even without a project marker', () => {
        // IntelliJ's `out/production` is no marker, so the walk finds nothing and
        // the folder order alone decides - including whose jar backs the classes.
        const first = path.join(path.sep, 'work', 'projA');
        const second = path.join(path.sep, 'work', 'projB');
        const candidates = compilerCandidates({
            workspaceRoots: [first, second],
            activeFile: path.join(second, 'src', 'Test.mj'),
        });

        assert.deepStrictEqual(candidates, [
            mavenOutput(second),
            mavenOutput(first),
            path.join(second, JAR_NAME),
            path.join(first, JAR_NAME),
        ]);
    });

    test('a folder whose name prefixes another is not mistaken for it', () => {
        const short = path.join(path.sep, 'work', 'proj');
        const long = path.join(path.sep, 'work', 'projB');
        const candidates = compilerCandidates({
            workspaceRoots: [short, long],
            activeFile: path.join(long, 'Test.mj'),
        });

        assert.strictEqual(candidates[0], mavenOutput(long));
    });
});

suite('compilerClasspath', () => {
    const CLASSES = path.join(WORKSPACE, 'target', 'classes');
    const JAR = path.join(WORKSPACE, JAR_NAME);

    test('a jar stands alone - it carries javassist, gson and the template', () => {
        const entries = compilerClasspath({
            found: JAR,
            candidates: [JAR, path.join(EXTENSION, JAR_NAME)],
            isDirectory: () => false,
        });

        assert.deepStrictEqual(entries, [JAR]);
    });

    test("a student's class directory is paired with the reference jar behind it", () => {
        // target/classes holds their ssw.mj.impl.* and nothing else: javassist and
        // gson are dependencies, not build output.
        const entries = compilerClasspath({
            found: CLASSES,
            candidates: [CLASSES, JAR],
            isDirectory: (candidate) => candidate === CLASSES,
        });

        assert.deepStrictEqual(entries, [CLASSES, JAR]);
    });

    test("the student's entry comes first, always", () => {
        // Reversed, the reference parser would shadow the student's.
        const entries = compilerClasspath({
            found: CLASSES,
            candidates: [JAR, CLASSES],
            isDirectory: (candidate) => candidate === CLASSES,
        });

        assert.strictEqual(entries[0], CLASSES);
    });

    test('a directory with no jar anywhere is offered alone, not silently dropped', () => {
        // It will not get far, but the probe reporting what is missing beats the
        // extension deciding there is no compiler at all.
        const entries = compilerClasspath({
            found: CLASSES,
            candidates: [CLASSES],
            isDirectory: () => true,
        });

        assert.deepStrictEqual(entries, [CLASSES]);
    });

    test('a jar that does not exist is not paired in', () => {
        const entries = compilerClasspath({
            found: CLASSES,
            candidates: [CLASSES, JAR],
            isDirectory: (candidate) => candidate === CLASSES,
            exists: () => false,
        });

        assert.deepStrictEqual(entries, [CLASSES]);
    });
});

suite('compilerWatchTargets', () => {
    const CLASSES = path.join(WORKSPACE, 'target', 'classes');
    const JAR = path.join(WORKSPACE, JAR_NAME);

    test('a build output is watched as a tree of class files', () => {
        // One `javac` run writes a file per class, at whatever depth the package
        // puts it, so the whole tree is the unit rather than any one file.
        const targets = compilerWatchTargets([CLASSES], () => true);

        assert.deepStrictEqual(targets, [{ base: CLASSES, pattern: '**/*.class' }]);
    });

    test('a jar is watched by name from its folder, not as a file', () => {
        // A build replaces a jar by writing a temporary and renaming over the
        // target, which a watcher on the file itself can miss entirely.
        const targets = compilerWatchTargets([JAR], () => false);

        assert.deepStrictEqual(targets, [{ base: WORKSPACE, pattern: JAR_NAME }]);
    });

    test('every entry is watched, the reference jar behind the student included', () => {
        // Replacing MicroJava.jar is the same event one level up: the compiler
        // answering questions is not the one that answered the last ones.
        const targets = compilerWatchTargets([CLASSES, JAR], (candidate) => candidate === CLASSES);

        assert.deepStrictEqual(targets, [
            { base: CLASSES, pattern: '**/*.class' },
            { base: WORKSPACE, pattern: JAR_NAME },
        ]);
    });

    test('the glob uses forward slashes, whatever the platform separator is', () => {
        // It is a glob and not a path: a backslash in it reads as an escape.
        const targets = compilerWatchTargets([CLASSES], () => true);

        assert.ok(!targets[0].pattern.includes('\\'), targets[0].pattern);
    });

    test('no compiler is nothing to watch', () => {
        assert.deepStrictEqual(
            compilerWatchTargets([], () => true),
            [],
        );
    });

    test('a searched project is watched from its root, so a first build and a clean are noticed (#35)', () => {
        // The output does not exist before the first build, and a watcher cannot sit on a missing folder.
        const targets = compilerSearchWatchTargets([CLASSES, path.join(WORKSPACE, 'out', 'production', 'mj'), JAR]);

        assert.deepStrictEqual(
            targets.map((target) => target.base),
            [WORKSPACE],
        );
        assert.match(
            targets[0].pattern,
            /^\{target,target\/classes,out,out\/production,out\/production\/\*,MicroJava\.jar\}$/,
        );
    });

    test('an unchanged resolution keeps its watcher key, so a tab switch does not rebuild the watchers (#57)', () => {
        // Rebuilding them disposes the recursive class watcher, and a rebuild landing in that gap is missed.
        const searched = [CLASSES, JAR];
        const before = compilerWatchKey([CLASSES], searched, () => true);

        assert.strictEqual(
            compilerWatchKey([CLASSES], [...searched], () => true),
            before,
        );
    });

    test('the watcher key changes with a new searched root or an entry turning into a directory (#57)', () => {
        const OTHER = path.join(path.sep, 'work', 'other', 'target', 'classes');
        const key = compilerWatchKey([JAR], [CLASSES], () => false);

        assert.notStrictEqual(
            compilerWatchKey([JAR], [CLASSES, OTHER], () => false),
            key,
        );
        assert.notStrictEqual(
            compilerWatchKey([JAR], [CLASSES], () => true),
            key,
        );
    });
});

suite('the course handout, as downloaded', () => {
    // An IntelliJ project with no build file: `.idea/`, `lib/` with javassist
    // and gson, sources and `.mj` files under `MicroJava Compiler/`, and the
    // build output in `out/production/MicroJava/` - which holds the institute's
    // template too, because the handout ships it as source.
    const PROJECT = path.join(path.sep, 'home', 'student', 'MicroJavaSkeleton');
    const OUTPUT = path.join(PROJECT, 'out', 'production', 'MicroJava');
    const LIB = path.join(PROJECT, 'lib');

    test('the walk up from a .mj file finds the project by its .idea folder', () => {
        const candidates = compilerCandidates({
            // A file opened on its own: no workspace folder to search, so the walk
            // is the only way to the project.
            workspaceRoots: [],
            activeFile: path.join(PROJECT, 'MicroJava Compiler', 'TestProgram.mj'),
            exists: (candidate) => candidate === path.join(PROJECT, '.idea'),
            readDirectory: (directory) => (directory === path.join(PROJECT, 'out', 'production') ? ['MicroJava'] : []),
        });

        assert.ok(candidates.includes(OUTPUT), candidates.join('\n'));
    });

    test("the project's lib jars complete the classpath, with no MicroJava.jar anywhere", () => {
        const entries = compilerClasspath({
            found: OUTPUT,
            candidates: [OUTPUT],
            isDirectory: (candidate) => candidate === OUTPUT,
            listFiles: (directory) => (directory === LIB ? ['javassist.jar', 'gson-2.10.1.jar', 'README.txt'] : []),
        });

        assert.deepStrictEqual(entries, [OUTPUT, path.join(LIB, 'gson-2.10.1.jar'), path.join(LIB, 'javassist.jar')]);
    });

    test('lib jars go after the student and before a reference jar', () => {
        const classes = path.join(PROJECT, 'target', 'classes');
        const jar = path.join(PROJECT, JAR_NAME);
        const entries = compilerClasspath({
            found: classes,
            candidates: [classes, jar],
            isDirectory: (candidate) => candidate === classes,
            listFiles: (directory) => (directory === LIB ? ['javassist.jar'] : []),
        });

        assert.deepStrictEqual(entries, [classes, path.join(LIB, 'javassist.jar'), jar]);
    });
});
