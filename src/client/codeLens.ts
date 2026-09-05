import * as vscode from 'vscode';

export class MicroJavaCodeLensProvider implements vscode.CodeLensProvider {
  provideCodeLenses(document: vscode.TextDocument, _: vscode.CancellationToken): vscode.CodeLens[] {
    const codeLenses: vscode.CodeLens[] = [];
    // No trailing `{`: MicroJava puts the local declarations of a method
    // between the parameter list and the block, so the canonical
    //   void main()
    //     int x;
    //   {
    // never has the brace on the same line.
    const mainRegex = /^\s*void\s+main\s*\(\s*\)/;

    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text;
      if (mainRegex.test(text)) {
        const position = new vscode.Position(line, 0);
        const range = new vscode.Range(position, position);
        codeLenses.push(
          new vscode.CodeLens(range, {
            title: '▶ Run MicroJava File',
            command: 'microjava.runFile',
            arguments: [],
          })
        );
      }
    }

    return codeLenses;
  }
}
