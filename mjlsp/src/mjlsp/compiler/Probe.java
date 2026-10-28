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
 * Reports what the configured compiler looks like by reading class entries only,
 * never loading a class (loading would instrument and freeze the parser).
 * Load and trace checks need a deep probe. See docs/ARCHITECTURE.md "Milestone detection".
 */
public final class Probe {

    private Probe() {
    }

    /** The four classes the student writes; looked for in the primary entry only, absence is a milestone, not a warning. */
    private static final String[] MILESTONE_CLASSES = {
            "ssw/mj/impl/Scanner.class",
            "ssw/mj/impl/Parser.class",
            "ssw/mj/impl/Tab.class",
            "ssw/mj/impl/Code.class",
    };

    /** The institute's template classes; looked for in every entry (it may ship as source or as a dependency), absence warns. */
    private static final String[] INFRASTRUCTURE_CLASSES = {
            "ssw/mj/TracingClassLoader.class",
            "ssw/mj/Recorder.class",
            "ssw/mj/Errors.class",
            "ssw/mj/scanner/Token.class",
            "ssw/mj/symtab/Obj.class",
            "ssw/mj/symtab/Scope.class",
            "ssw/mj/symtab/Struct.class",
            "ssw/mj/codegen/Decoder.class",
    };

    /**
     * Third-party libraries the tracing needs, with one proof class each.
     * An array, not Map.of: Map.of iteration order changes per JVM run.
     */
    private static final String[][] REQUIRED_LIBRARIES = {
            { "javassist", "javassist/ClassPool.class" },
            { "gson", "com/google/gson/Gson.class" },
    };

    /**
     * Probes a whole classpath, the student's own compiler first. Milestone classes
     * count in the primary entry only; everything else in any entry.
     * See docs/ARCHITECTURE.md "Milestone detection".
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
            // Primary entry only; absent = milestone, not misconfiguration.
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

        // Need a real load and parse, so null unless deep.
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

    /** The entries of one classpath element, or null when it cannot be read (not an error for a support entry). */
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
        // Closed before returning, so nothing is held open across requests.
        Set<String> names = new HashSet<>();
        try (ZipFile zip = new ZipFile(jar.toFile())) {
            zip.stream().forEach(entry -> names.add(entry.getName()));
        }
        return names::contains;
    }
}
