import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export const EXTENSION_ID = 'PunzFlorian.microjava-support';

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

/** A file inside the installed extension's directory, if it exists. */
export function extensionFile(...segments: string[]): string | undefined {
  const ext = vscode.extensions.getExtension(EXTENSION_ID);
  if (!ext) {
    return undefined;
  }
  const file = path.join(ext.extensionPath, ...segments);
  return fs.existsSync(file) ? file : undefined;
}

/**
 * Whether the adapter jar the extension spawns is actually built.
 *
 * `mjlsp.jar` is a build artefact, not source, and a missing one is invisible
 * at run time by design: the extension falls back to the ANTLR tier and keeps
 * working. In a test that silence is the wrong answer - every compiler-tier
 * expectation then dies on a timeout that reads like a broken adapter rather
 * than a missing build step, which is exactly how this suite once looked
 * regressed when it was only unbuilt.
 */
export function adapterJarIsPresent(): boolean {
  return extensionFile('mjlsp', 'mjlsp.jar') !== undefined;
}

/** The compiler jar is not source, so tests that compile skip without it. */
export function jarIsPresent(): boolean {
  return extensionFile('MicroJava.jar') !== undefined;
}

/** Discards buffer edits so a fixture is never left modified on disk. */
export async function revertActiveEditor(): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
}
