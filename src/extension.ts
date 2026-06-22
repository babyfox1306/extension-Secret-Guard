import * as vscode from 'vscode';
import {
  detectSecrets,
  detectTrackedEnvFile,
  getDetectorConfig,
  isEnvFile,
  isGitTracked,
  scanPlainText,
  SecretMatch,
  shouldIgnorePath,
} from './detector';

const DIAGNOSTIC_SOURCE = 'secret-guard';

let diagnosticCollection: vscode.DiagnosticCollection;
let secretDecorationType: vscode.TextEditorDecorationType;
let statusBarItem: vscode.StatusBarItem;

export function activate(context: vscode.ExtensionContext): void {
  diagnosticCollection = vscode.languages.createDiagnosticCollection(DIAGNOSTIC_SOURCE);
  context.subscriptions.push(diagnosticCollection);

  secretDecorationType = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('diffEditor.removedTextBackground'),
    isWholeLine: true,
    overviewRulerColor: new vscode.ThemeColor('editorError.foreground'),
    overviewRulerLane: vscode.OverviewRulerLane.Full,
  });
  context.subscriptions.push(secretDecorationType);

  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBarItem.command = 'secretGuard.scanWorkspace';
  context.subscriptions.push(statusBarItem);

  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((doc) => {
      void refreshDocument(doc);
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      void refreshDocument(e.document);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      diagnosticCollection.delete(doc.uri);
      updateEditorDecorations();
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      void refreshDocument(doc);
    }),
    vscode.workspace.onWillSaveTextDocument((event) => {
      handleWillSave(event);
    }),
    vscode.window.onDidChangeActiveTextEditor(() => {
      updateEditorDecorations();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('secretGuard')) {
        void refreshAllOpenDocuments();
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('secretGuard.scanWorkspace', () => {
      void scanWorkspace();
    })
  );

  void refreshAllOpenDocuments();
}

export function deactivate(): void {
  diagnosticCollection?.dispose();
  secretDecorationType?.dispose();
  statusBarItem?.dispose();
}

async function collectMatches(document: vscode.TextDocument): Promise<SecretMatch[]> {
  const config = getDetectorConfig();
  if (!config.enabled) {
    return [];
  }

  const matches = detectSecrets(document, config);
  const envMatch = await detectTrackedEnvFile(document, config);
  if (envMatch) {
    matches.unshift(envMatch);
  }
  return matches;
}

async function refreshDocument(document: vscode.TextDocument): Promise<void> {
  if (document.uri.scheme !== 'file' && document.uri.scheme !== 'untitled') {
    return;
  }

  const matches = await collectMatches(document);
  applyDiagnostics(document, matches);
  updateEditorDecorations();
  updateStatusBar();
}

async function refreshAllOpenDocuments(): Promise<void> {
  for (const doc of vscode.workspace.textDocuments) {
    await refreshDocument(doc);
  }
}

function applyDiagnostics(document: vscode.TextDocument, matches: SecretMatch[]): void {
  const diagnostics = matches.map((m) => {
    const d = new vscode.Diagnostic(m.range, m.message, vscode.DiagnosticSeverity.Error);
    d.source = DIAGNOSTIC_SOURCE;
    d.code = m.type.toLowerCase().replace(/\s+/g, '-');
    return d;
  });
  diagnosticCollection.set(document.uri, diagnostics);
}

function updateEditorDecorations(): void {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !secretDecorationType) {
    return;
  }

  const diags = diagnosticCollection.get(editor.document.uri) ?? [];
  const ranges = diags.map((d) => editor.document.lineAt(d.range.start.line).range);
  editor.setDecorations(secretDecorationType, ranges);
}

function updateStatusBar(): void {
  const total = vscode.workspace.textDocuments.reduce((sum, doc) => {
    return sum + (diagnosticCollection.get(doc.uri)?.length ?? 0);
  }, 0);

  if (total > 0) {
    statusBarItem.text = `$(shield) ${total} secret${total > 1 ? 's' : ''}`;
    statusBarItem.tooltip = 'Secret Guard: possible secrets detected — click to scan workspace';
    statusBarItem.show();
  } else {
    statusBarItem.hide();
  }
}

function handleWillSave(event: vscode.TextDocumentWillSaveEvent): void {
  const config = getDetectorConfig();
  const warnOnSave = vscode.workspace.getConfiguration('secretGuard').get<boolean>('warnOnSave', true);
  if (!config.enabled || !warnOnSave) {
    return;
  }

  const matches = detectSecrets(event.document, config);
  const highMatches = matches.filter((m) => m.confidence === 'high');

  if (highMatches.length === 0) {
    return;
  }

  const types = [...new Set(highMatches.map((m) => m.type))].join(', ');
  event.waitUntil(
    vscode.window
      .showWarningMessage(
        `⚠️ File chứa secret (${types}), vẫn lưu?`,
        { modal: false },
        'Vẫn lưu',
        'Xem chi tiết'
      )
      .then((choice) => {
        if (choice === 'Xem chi tiết') {
          void vscode.window.showWarningMessage(
            highMatches.map((m) => `L${m.range.start.line + 1}: ${m.message}`).join('\n'),
            { modal: true }
          );
        }
      })
  );
}

async function scanWorkspace(): Promise<void> {
  const config = getDetectorConfig();
  if (!config.enabled) {
    void vscode.window.showInformationMessage('Secret Guard is disabled.');
    return;
  }

  const folders = vscode.workspace.workspaceFolders;
  if (!folders?.length) {
    void vscode.window.showWarningMessage('No workspace folder open.');
    return;
  }

  const exclude = '{**/node_modules/**,**/.git/**,**/out/**,**/dist/**,**/*.vsix}';
  const files = await vscode.workspace.findFiles('**/*', exclude, 5000);

  interface Finding {
    file: string;
    line: number;
    type: string;
    confidence: string;
    message: string;
  }

  const findings: Finding[] = [];

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Secret Guard: Scanning workspace…',
      cancellable: false,
    },
    async () => {
      for (const uri of files) {
        const relativePath = vscode.workspace.asRelativePath(uri, false);
        if (shouldIgnorePath(relativePath, config.ignorePaths)) {
          continue;
        }

        try {
          const bytes = await vscode.workspace.fs.readFile(uri);
          const text = new TextDecoder().decode(bytes);
          const matches = scanPlainText(text, config);

          if (config.patterns.trackedEnvFile && isEnvFile(uri.fsPath)) {
            const tracked = await isGitTracked(uri.fsPath);
            if (tracked) {
              matches.unshift({
                line: 0,
                startCol: 0,
                endCol: 0,
                type: 'Tracked .env File',
                confidence: 'high',
                message: '.env file is tracked by git — remove it from version control',
              });
            }
          }

          for (const m of matches) {
            findings.push({
              file: relativePath,
              line: m.line + 1,
              type: m.type,
              confidence: m.confidence,
              message: m.message,
            });
          }
        } catch {
          // unreadable file — skip
        }
      }
    }
  );

  if (findings.length === 0) {
    void vscode.window.showInformationMessage('Secret Guard: No secrets found in workspace.');
    return;
  }

  const items = findings.map((f) => ({
    label: `${f.file}:${f.line}`,
    description: `[${f.confidence}] ${f.type}`,
    detail: f.message,
    finding: f,
  }));

  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: `${findings.length} possible secret(s) found — select to open`,
    matchOnDescription: true,
    matchOnDetail: true,
  });

  if (picked) {
    const doc = await vscode.workspace.openTextDocument(
      vscode.Uri.joinPath(folders[0].uri, picked.finding.file)
    );
    const editor = await vscode.window.showTextDocument(doc);
    const line = picked.finding.line - 1;
    const pos = new vscode.Position(line, 0);
    editor.selection = new vscode.Selection(pos, pos);
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }
}
