import * as vscode from 'vscode';
import {
  DetectorConfig,
  isEnvFile,
  PlainSecretMatch,
  scanPlainText,
  shouldIgnorePath,
} from './detector-core';

export type { Confidence, DetectorConfig, PlainSecretMatch } from './detector-core';
export { isEnvFile, scanPlainText, shouldIgnorePath } from './detector-core';

export interface SecretMatch {
  range: vscode.Range;
  type: string;
  confidence: import('./detector-core').Confidence;
  message: string;
}

export function getDetectorConfig(): DetectorConfig {
  const cfg = vscode.workspace.getConfiguration('secretGuard');
  return {
    enabled: cfg.get<boolean>('enabled', true),
    patterns: {
      awsAccessKey: cfg.get<boolean>('patterns.awsAccessKey', true),
      awsSecretKey: cfg.get<boolean>('patterns.awsSecretKey', true),
      stripe: cfg.get<boolean>('patterns.stripe', true),
      github: cfg.get<boolean>('patterns.github', true),
      googleApi: cfg.get<boolean>('patterns.googleApi', true),
      openai: cfg.get<boolean>('patterns.openai', true),
      anthropic: cfg.get<boolean>('patterns.anthropic', true),
      slack: cfg.get<boolean>('patterns.slack', true),
      genericAssignment: cfg.get<boolean>('patterns.genericAssignment', true),
      privateKey: cfg.get<boolean>('patterns.privateKey', true),
      trackedEnvFile: cfg.get<boolean>('patterns.trackedEnvFile', true),
    },
    customPatterns: cfg.get<
      Array<{ name: string; pattern: string; confidence: import('./detector-core').Confidence }>
    >('customPatterns', []),
    ignorePaths: cfg.get<string[]>('ignorePaths', []),
  };
}

function plainToSecretMatch(document: vscode.TextDocument, plain: PlainSecretMatch): SecretMatch {
  return {
    range: new vscode.Range(plain.line, plain.startCol, plain.line, plain.endCol),
    type: plain.type,
    confidence: plain.confidence,
    message: plain.message,
  };
}

export function detectSecrets(
  document: vscode.TextDocument,
  config?: DetectorConfig
): SecretMatch[] {
  const cfg = config ?? getDetectorConfig();
  if (!cfg.enabled) {
    return [];
  }

  const relativePath = vscode.workspace.asRelativePath(document.uri, false);
  if (shouldIgnorePath(relativePath, cfg.ignorePaths)) {
    return [];
  }

  return scanPlainText(document.getText(), cfg).map((m) => plainToSecretMatch(document, m));
}

export async function isGitTracked(filePath: string): Promise<boolean> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders?.length) {
    return false;
  }
  const { execFile } = await import('child_process');
  const { promisify } = await import('util');
  const execFileAsync = promisify(execFile);

  for (const folder of folders) {
    if (!filePath.startsWith(folder.uri.fsPath)) {
      continue;
    }
    const relative = filePath.slice(folder.uri.fsPath.length).replace(/^[/\\]/, '');
    try {
      await execFileAsync('git', ['ls-files', '--error-unmatch', relative], {
        cwd: folder.uri.fsPath,
      });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function detectTrackedEnvFile(
  document: vscode.TextDocument,
  config?: DetectorConfig
): Promise<SecretMatch | null> {
  const cfg = config ?? getDetectorConfig();
  if (!cfg.enabled || !cfg.patterns.trackedEnvFile) {
    return null;
  }
  if (!isEnvFile(document.fileName)) {
    return null;
  }
  const tracked = await isGitTracked(document.fileName);
  if (!tracked) {
    return null;
  }
  return {
    range: new vscode.Range(0, 0, 0, document.lineAt(0).text.length),
    type: 'Tracked .env File',
    confidence: 'high',
    message: '.env file is tracked by git — remove it from version control',
  };
}
