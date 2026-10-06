import { CompletionItem, CompletionItemKind, InsertTextFormat } from 'vscode-languageserver';

/** Flat, non-scoped names collected by `SymbolCollector`. */
export interface Symbols {
  variables: string[];
  methods: string[];
  classes: string[];
}

export const KEYWORDS = [
  'program',
  'class',
  'singleton',
  'final',
  'void',
  'if',
  'else',
  'while',
  'break',
  'return',
  'read',
  'print',
  'new'
];

/**
 * Completion items for one document's symbols. Only methods get a snippet: MicroJava has no
 * constructors, so class names are always written bare (`new Node;`).
 */
export function buildCompletions(symbols: Symbols): CompletionItem[] {
  const completions: CompletionItem[] = [];

  symbols.classes.forEach(cls => {
    completions.push({
      label: cls,
      kind: CompletionItemKind.Class,
      detail: 'Class'
    });
  });

  symbols.methods.forEach(method => {
    completions.push({
      label: method,
      kind: CompletionItemKind.Method,
      detail: 'Method',
      insertText: `${method}($0)`,
      insertTextFormat: InsertTextFormat.Snippet
    });
  });

  symbols.variables.forEach(variable => {
    completions.push({
      label: variable,
      kind: CompletionItemKind.Variable,
      detail: 'Variable'
    });
  });

  KEYWORDS.forEach(keyword => {
    completions.push({
      label: keyword,
      kind: CompletionItemKind.Keyword,
      detail: 'Keyword'
    });
  });

  return completions;
}
