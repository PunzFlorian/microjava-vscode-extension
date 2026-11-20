import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
{
    ignores: ["src/grammar/generated/**"],
},
js.configs.recommended,
tseslint.configs.recommended,
{
    files: ["**/*.ts"],
    rules: {
        "@typescript-eslint/naming-convention": ["error", {
            selector: "import",
            format: ["camelCase", "PascalCase"],
        }],

        // Leading underscore marks a parameter an interface makes us accept.
        "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],

        curly: "error",
        eqeqeq: "error",
        "no-throw-literal": "error",
        semi: "error",
    },
},

// The process boundary, enforced rather than described.
//
// The extension host and the language server are separate processes with
// separate module graphs. A `vscode` import in the server crashes it on load,
// and the failure is confusing rather than obvious - the server dies before it
// can say anything, and the editor reports only that the language client
// stopped. Directories now say which side a file is on; these rules make the
// compiler agree.
{
    files: ["src/server/**/*.ts"],
    rules: {
        "no-restricted-imports": ["error", {
            paths: [{
                name: "vscode",
                message:
                    "src/server runs in the language server, which has no vscode module. " +
                    "Use vscode-languageserver types, and node:url's fileURLToPath for a URI.",
            }],
        }],
    },
},
{
    files: ["src/client/**/*.ts"],
    rules: {
        "no-restricted-imports": ["error", {
            patterns: [{
                group: ["vscode-languageserver", "vscode-languageserver/*"],
                message:
                    "src/client runs in the extension host. Use vscode-languageclient to talk " +
                    "to the server, and src/shared for anything both halves need to agree on.",
            }],
        }],
    },
},

// The adapter and the contract are pure on purpose: the adapter so the same
// JSON-RPC client can serve something that is not an editor, and shared/
// because both processes import it.
{
    files: ["src/adapter/**/*.ts", "src/shared/**/*.ts"],
    rules: {
        "no-restricted-imports": ["error", {
            paths: [{
                name: "vscode",
                message: "src/adapter and src/shared must stay free of editor and LSP types.",
            }],
            patterns: [{
                group: [
                    "vscode-languageserver",
                    "vscode-languageserver/*",
                    "vscode-languageclient",
                    "vscode-languageclient/*",
                ],
                message: "src/adapter and src/shared must stay free of editor and LSP types.",
            }],
        }],
    },
});
