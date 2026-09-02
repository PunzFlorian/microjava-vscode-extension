import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export function fixture(name: string): vscode.Uri {
  const workspace = vscode.workspace.workspaceFolders?.[0];
  if (!workspace) {
    throw new Error('no workspace folder - check workspaceFolder in .vscode-test.mjs');
  }
  return vscode.Uri.file(path.join(workspace.uri.fsPath, name));
}

/** Polls until `predicate` holds, so tests do not depend on fixed sleeps. */
export async function waitFor<T>(
  what: string,
  predicate: () => T | undefined | Promise<T | undefined>,
  timeoutMs = 20000
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await predicate();
    if (value !== undefined && value !== false) {
      return value as T;
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out after ${timeoutMs}ms waiting for: ${what}`);
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

export function diagnosticsFrom(uri: vscode.Uri, source: string): vscode.Diagnostic[] {
  return vscode.languages.getDiagnostics(uri).filter(d => d.source === source);
}

/** Opens a fixture in the editor, which is what activates the extension. */
export async function openFixture(name: string): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument(fixture(name));
  await vscode.window.showTextDocument(document);
  return document;
}

export async function closeAllEditors(): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

/**
 * The compiler jar is not part of the source tree, so the tests that actually
 * compile something have to skip rather than fail when it is absent.
 */
export function jarIsPresent(extensionId: string): boolean {
  const ext = vscode.extensions.getExtension(extensionId);
  if (!ext) {
    return false;
  }
  return fs.existsSync(path.join(ext.extensionPath, 'MicroJava.jar'));
}

/** Discards buffer edits so a fixture is never left modified on disk. */
export async function revertActiveEditor(): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
}
