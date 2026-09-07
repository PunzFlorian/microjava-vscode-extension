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

    /** Classes the adapter reflects into, as jar entry names. */
    private static final String[] REQUIRED_CLASSES = {
            "ssw/mj/TracingClassLoader.class",
            "ssw/mj/Recorder.class",
            "ssw/mj/Errors.class",
            "ssw/mj/impl/Parser.class",
            "ssw/mj/impl/Scanner.class",
            "ssw/mj/impl/Tab.class",
            "ssw/mj/scanner/Token.class",
            "ssw/mj/symtab/Obj.class",
            "ssw/mj/symtab/Scope.class",
            "ssw/mj/symtab/Struct.class",
    };

    /** Third-party classes the institute's tracing infrastructure needs. */
    private static final Map<String, String> REQUIRED_LIBRARIES = Map.of(
            "javassist", "javassist/ClassPool.class",
            "gson", "com/google/gson/Gson.class");

    public static Map<String, Object> run(String compilerPath, String adapterVersion, int protocolVersion,
            Pipeline deepProbe) {
        return run(compilerPath == null ? List.of() : List.of(compilerPath), adapterVersion,
                protocolVersion, deepProbe);
    }

    /**
     * Probes a whole classpath, the student's own compiler first.
     *
     * The split matters and is not cosmetic. **Classes are looked for in the
     * primary entry only**: the reference jar carries a complete
     * {@code ssw.mj.impl}, so counting its classes would report a milestone the
     * student has not reached - they would be offered goto-def and type errors
     * backed by a solution they did not write. **Libraries are looked for
     * across every entry**, because javassist and gson are infrastructure that
     * the reference jar is there to supply; a student's {@code target/classes}
     * is not expected to contain them and warning about it would be noise.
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
            for (String entry : REQUIRED_CLASSES) {
                String className = entry.substring(0, entry.length() - ".class".length()).replace('/', '.');
                boolean found = entries.has(entry);
                classes.put(className, found);
                if (!found) {
                    warnings.add("Missing from the compiler: " + className);
                }
            }
            List<Entries> everywhere = new ArrayList<>();
            everywhere.add(entries);
            for (String support : compilerEntries.subList(1, compilerEntries.size())) {
                Entries supportEntries = entriesOf(Path.of(support));
                if (supportEntries != null) {
                    everywhere.add(supportEntries);
                }
            }

            for (Map.Entry<String, String> library : REQUIRED_LIBRARIES.entrySet()) {
                boolean found = false;
                for (Entries source : everywhere) {
                    found = found || source.has(library.getValue());
                }
                libraries.put(library.getKey(), found);
                if (!found) {
                    warnings.add("Missing from the compiler's classpath: " + library.getKey()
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
        result.put("libraries", libraries);
        result.put("tracing", tracing);
        result.put("warnings", warnings);
        return result;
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
