package mjlsp.compiler;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipFile;

/**
 * Reports what the configured compiler looks like, without running any of it.
 *
 * Deliberately inspection-only: it reads class *entries* out of a jar or off
 * disk and never loads a class. Loading {@code ssw.mj.impl.Parser} through a
 * TracingClassLoader instruments it and freezes it in javassist's static
 * {@code ClassPool.getDefault()}, so a probe that loaded eagerly would decide
 * the outcome of the compile it is supposed to be describing.
 *
 * The full capability probe needs two checks that this one cannot make: that
 * the parser loads at all (a renamed {@code t}/{@code la} field fails loudly),
 * and that a known-good fixture yields a non-empty trace (a lower-case rule
 * method fails *silently*). Both need a real load and a real parse, so they
 * arrive with the pipeline and are reported as null until then.
 */
public final class Probe {

    private Probe() {
    }

    /**
     * The four classes the student writes, in the order the course builds them.
     *
     * These decide the milestone, so they are looked for in the **primary
     * entry only** and their absence is reported without a warning: a student
     * who has not written {@code Tab} yet has nothing wrong with their setup.
     */
    private static final String[] MILESTONE_CLASSES = {
            "ssw/mj/impl/Scanner.class",
            "ssw/mj/impl/Parser.class",
            "ssw/mj/impl/Tab.class",
            "ssw/mj/impl/Code.class",
    };

    /**
     * The institute's own classes, which the adapter reflects into.
     *
     * Looked for across **every** entry, for the same reason the libraries
     * are: they are infrastructure the student is not expected to have built.
     * Whether the handout ships the template as source (so it lands in their
     * {@code target/classes}) or as a dependency is not known and varies, and
     * scoping this to the primary entry would rule out every student in the
     * second case. Absent from the whole classpath is a real defect, so it
     * warns.
     */
    private static final String[] INFRASTRUCTURE_CLASSES = {
            "ssw/mj/TracingClassLoader.class",
            "ssw/mj/Recorder.class",
            "ssw/mj/Errors.class",
            "ssw/mj/scanner/Token.class",
            "ssw/mj/symtab/Obj.class",
            "ssw/mj/symtab/Scope.class",
            "ssw/mj/symtab/Struct.class",
    };

    /**
     * Third-party classes the institute's tracing infrastructure needs, and one
     * entry each that proves the library is there.
     *
     * A {@code String[][]} rather than a {@code Map.of}, because {@code Map.of}
     * **randomises its iteration order per JVM run** - it salts its hashing on
     * purpose, so nothing comes to depend on an order it does not promise.
     * That leaked all the way out: {@code libraries} came back
     * {@code javassist, gson} on one run and {@code gson, javassist} on the
     * next, and the sentence the extension shows a student whose classpath is
     * incomplete named them in whichever order that JVM happened to pick.
     * Same family as the trace's unstable {@code params} key order.
     */
    private static final String[][] REQUIRED_LIBRARIES = {
            { "javassist", "javassist/ClassPool.class" },
            { "gson", "com/google/gson/Gson.class" },
    };

    public static Map<String, Object> run(String compilerPath, String adapterVersion, int protocolVersion,
            Pipeline deepProbe) {
        return run(compilerPath == null ? List.of() : List.of(compilerPath), adapterVersion,
                protocolVersion, deepProbe);
    }

    /**
     * Probes a whole classpath, the student's own compiler first.
     *
     * The split matters and is not cosmetic. **The four milestone classes are
     * looked for in the primary entry only**: the reference jar carries a
     * complete {@code ssw.mj.impl}, so counting its classes would report a
     * milestone the student has not reached - they would be offered goto-def
     * and type errors backed by a solution they did not write. **Everything
     * else is looked for across every entry**, because the institute's
     * template, javassist and gson are infrastructure the reference jar is
     * there to supply; a student's {@code target/classes} is not expected to
     * contain them and warning about it would be noise.
     *
     * Presence in the primary entry is the *only* usable milestone signal, and
     * that is measured rather than assumed. Behaviour cannot substitute: with
     * the reference jar behind them, every one of the five rows - including an
     * empty directory - parses the fixture and produces a full trace and
     * symbol table, because the loader backfills {@code ssw.mj.impl} from the
     * jar. Strip {@code ssw/mj/impl/*} out of the support jar and the
     * discrimination becomes perfect but useless: javassist resolves
     * {@code Parser}'s references to {@code Tab} and {@code Code} while
     * instrumenting it, so nothing below the {@code code} row loads at all.
     */
    public static Map<String, Object> run(List<String> compilerEntries, String adapterVersion,
            int protocolVersion, Pipeline deepProbe) {
        String compilerPath = compilerEntries.isEmpty() ? null : compilerEntries.get(0);
        List<String> warnings = new ArrayList<>();

        Map<String, Object> adapter = new LinkedHashMap<>();
        adapter.put("version", adapterVersion);
        adapter.put("protocol", protocolVersion);

        Map<String, Object> java = new LinkedHashMap<>();
        java.put("version", System.getProperty("java.version"));
        java.put("vendor", System.getProperty("java.vendor"));

        Map<String, Object> compiler = new LinkedHashMap<>();
        compiler.put("path", compilerPath);

        Map<String, Object> classes = new LinkedHashMap<>();
        Map<String, Object> infrastructure = new LinkedHashMap<>();
        Map<String, Object> libraries = new LinkedHashMap<>();

        Entries entries = null;
        if (compilerPath == null) {
            compiler.put("kind", "unset");
            compiler.put("present", false);
            warnings.add("No compiler path was given (--compiler). Nothing can be analysed.");
        } else {
            Path path = Path.of(compilerPath);
            if (!Files.exists(path)) {
                compiler.put("kind", "missing");
                compiler.put("present", false);
                warnings.add("The compiler path does not exist: " + compilerPath);
            } else if (Files.isDirectory(path)) {
                compiler.put("kind", "directory");
                compiler.put("present", true);
                entries = name -> Files.isRegularFile(path.resolve(name));
            } else {
                compiler.put("kind", "jar");
                compiler.put("present", true);
                try {
                    entries = zipEntries(path);
                } catch (IOException e) {
                    compiler.put("kind", "unreadable");
                    warnings.add("Could not read " + compilerPath + " as a jar: " + e.getMessage());
                }
            }
        }

        if (entries != null) {
            // The student's own four classes, in the primary entry only. No
            // warning: an absent one is a milestone, not a misconfiguration.
            for (String entry : MILESTONE_CLASSES) {
                classes.put(classNameOf(entry), entries.has(entry));
            }

            List<Entries> everywhere = new ArrayList<>();
            everywhere.add(entries);
            for (String support : compilerEntries.subList(1, compilerEntries.size())) {
                Entries supportEntries = entriesOf(Path.of(support));
                if (supportEntries != null) {
                    everywhere.add(supportEntries);
                }
            }

            for (String entry : INFRASTRUCTURE_CLASSES) {
                String className = classNameOf(entry);
                boolean found = foundAnywhere(everywhere, entry);
                infrastructure.put(className, found);
                if (!found) {
                    warnings.add("Missing from the compiler's classpath: " + className
                            + ". It is part of the institute's template, not something a"
                            + " student writes, so put the reference compiler on the"
                            + " classpath beside your own build output.");
                }
            }

            for (String[] library : REQUIRED_LIBRARIES) {
                boolean found = foundAnywhere(everywhere, library[1]);
                libraries.put(library[0], found);
                if (!found) {
                    warnings.add("Missing from the compiler's classpath: " + library[0]
                            + ". The institute's TracingClassLoader needs it, so no derivation"
                            + " tree can be produced from this compiler alone.");
                }
            }
        }

        // Both of these need a real load and a real parse - see the class
        // comment - so they stay null unless the caller asked for a deep probe.
        Map<String, Object> tracing = new LinkedHashMap<>();
        if (deepProbe == null) {
            tracing.put("parserLoads", null);
            tracing.put("traceNonEmpty", null);
        } else {
            tracing.putAll(deepProbe.tracingChecks());
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("adapter", adapter);
        result.put("java", java);
        compiler.put("entries", List.copyOf(compilerEntries));
        result.put("compiler", compiler);
        result.put("classes", classes);
        result.put("infrastructure", infrastructure);
        result.put("libraries", libraries);
        result.put("tracing", tracing);
        // Null on a shallow probe: every check runs the student's compiler.
        result.put("behaviour", deepProbe == null ? null : deepProbe.behaviourChecks());
        result.put("warnings", warnings);
        return result;
    }

    /** `ssw/mj/impl/Tab.class` -> `ssw.mj.impl.Tab`. */
    private static String classNameOf(String entryName) {
        return entryName.substring(0, entryName.length() - ".class".length()).replace('/', '.');
    }

    private static boolean foundAnywhere(List<Entries> sources, String entryName) {
        for (Entries source : sources) {
            if (source.has(entryName)) {
                return true;
            }
        }
        return false;
    }

    /**
     * The entries of one classpath element, or null when it cannot be read.
     *
     * Unreadable is not an error for a *support* entry: the primary one has
     * already reported the compiler's kind, and a missing jar behind it shows
     * up as the libraries it was meant to supply going missing.
     */
    private static Entries entriesOf(Path path) {
        if (!Files.exists(path)) {
            return null;
        }
        if (Files.isDirectory(path)) {
            return name -> Files.isRegularFile(path.resolve(name));
        }
        try {
            return zipEntries(path);
        } catch (IOException e) {
            return null;
        }
    }

    /** Whether one class entry is present, however the compiler is laid out. */
    private interface Entries {
        boolean has(String entryName);
    }

    private static Entries zipEntries(Path jar) throws IOException {
        // Read the central directory once; the file is closed before returning,
        // so nothing is held open across requests.
        Set<String> names = new HashSet<>();
        try (ZipFile zip = new ZipFile(jar.toFile())) {
            zip.stream().forEach(entry -> names.add(entry.getName()));
        }
        return names::contains;
    }
}
