export type Confidence = 'high' | 'medium';

export interface DetectorConfig {
  enabled: boolean;
  patterns: {
    awsAccessKey: boolean;
    awsSecretKey: boolean;
    stripe: boolean;
    github: boolean;
    googleApi: boolean;
    openai: boolean;
    anthropic: boolean;
    slack: boolean;
    genericAssignment: boolean;
    privateKey: boolean;
    trackedEnvFile: boolean;
  };
  customPatterns: Array<{ name: string; pattern: string; confidence: Confidence }>;
  ignorePaths: string[];
}

interface PatternDef {
  id: keyof DetectorConfig['patterns'];
  name: string;
  confidence: Confidence;
  regex: RegExp;
  valueGroup?: number;
  message: (match: RegExpMatchArray) => string;
}

const PLACEHOLDER_RE =
  /^(xxx+|x+|your[_-]?key[_-]?here|changeme|replace[_-]?me|insert[_-]?here|todo|<[^>]+>|\$\{[^}]+\}|process\.env\.\w+|example|dummy|test|null|undefined|none|n\/a|placeholder|fake|sample|12345+|00000+)$/i;

const PLACEHOLDER_SUBSTRINGS = [
  'your_key',
  'your-key',
  'yourkey',
  'example.com',
  'example.org',
  'localhost',
  '127.0.0.1',
];

const BUILTIN_PATTERNS: PatternDef[] = [
  {
    id: 'awsAccessKey',
    name: 'AWS Access Key',
    confidence: 'high',
    regex: /\b(AKIA[0-9A-Z]{16})\b/g,
    message: () => "Possible AWS access key — don't commit this",
  },
  {
    id: 'awsSecretKey',
    name: 'AWS Secret Key',
    confidence: 'high',
    regex: /(?:aws[_-]?secret[_-]?access[_-]?key|aws_secret_access_key)\s*[=:]\s*['"]?([A-Za-z0-9/+=]{40})['"]?/gi,
    valueGroup: 1,
    message: () => "Possible AWS secret key — don't commit this",
  },
  {
    id: 'stripe',
    name: 'Stripe Key',
    confidence: 'high',
    regex: /\b((?:sk|rk|pk)_live_[A-Za-z0-9]{20,})\b/g,
    message: () => "Possible Stripe live key — don't commit this",
  },
  {
    id: 'github',
    name: 'GitHub Token',
    confidence: 'high',
    regex: /\b((?:ghp|gho|ghs|ghu|ghr|ghs)_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    message: () => "Possible GitHub token — don't commit this",
  },
  {
    id: 'googleApi',
    name: 'Google API Key',
    confidence: 'high',
    regex: /\b(AIza[0-9A-Za-z\-_]{35})\b/g,
    message: () => "Possible Google API key — don't commit this",
  },
  {
    id: 'openai',
    name: 'OpenAI API Key',
    confidence: 'high',
    regex: /\b(sk-[A-Za-z0-9]{20,})\b/g,
    message: () => "Possible OpenAI API key — don't commit this",
  },
  {
    id: 'anthropic',
    name: 'Anthropic API Key',
    confidence: 'high',
    regex: /\b(sk-ant-[A-Za-z0-9\-_]{20,})\b/g,
    message: () => "Possible Anthropic API key — don't commit this",
  },
  {
    id: 'slack',
    name: 'Slack Token',
    confidence: 'high',
    regex: /\b(xox[baprs]-[A-Za-z0-9\-]{10,})\b/g,
    message: () => "Possible Slack token — don't commit this",
  },
  {
    id: 'genericAssignment',
    name: 'Generic Secret Assignment',
    confidence: 'medium',
    regex:
      /\b(?:API[_-]?KEY|SECRET[_-]?KEY|SECRET|PASSWORD|TOKEN|AUTH[_-]?TOKEN|PRIVATE[_-]?KEY)\s*[=:]\s*['"]?([^\s'"]{17,})['"]?/gi,
    valueGroup: 1,
    message: (m) => `Possible secret in ${m[0].split(/[=:]/)[0].trim()} — don't commit this`,
  },
  {
    id: 'privateKey',
    name: 'Private Key',
    confidence: 'high',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
    message: () => "Private key header detected — don't commit this",
  },
];

export interface PlainSecretMatch {
  line: number;
  startCol: number;
  endCol: number;
  type: string;
  confidence: Confidence;
  message: string;
}

export function shouldIgnorePath(relativePath: string, ignorePaths: string[]): boolean {
  const normalized = relativePath.replace(/\\/g, '/');
  for (const glob of ignorePaths) {
    if (matchGlob(normalized, glob.replace(/\\/g, '/'))) {
      return true;
    }
  }
  return false;
}

function matchGlob(path: string, pattern: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '{{GLOBSTAR}}')
    .replace(/\*/g, '[^/]*')
    .replace(/{{GLOBSTAR}}/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i').test(path);
}

function isPlaceholder(value: string): boolean {
  const trimmed = value.trim().replace(/^['"]|['"]$/g, '');
  if (trimmed.length === 0) {
    return true;
  }
  if (PLACEHOLDER_RE.test(trimmed)) {
    return true;
  }
  if (/^[xX\-_./:]+$/.test(trimmed) || /^[xX]{8,}$/.test(trimmed.replace(/[^xX]/g, ''))) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  if (PLACEHOLDER_SUBSTRINGS.some((s) => lower.includes(s))) {
    return true;
  }
  if (/^<.*>$/.test(trimmed) || /^\$\{.*\}$/.test(trimmed)) {
    return true;
  }
  if (/^process\.env\./i.test(trimmed)) {
    return true;
  }
  const withoutPrefix = trimmed.replace(
    /^(?:sk_live_|pk_live_|rk_live_|sk-ant-|sk-|ghp_|gho_|ghs_|github_pat_|xox[baprs]-|AKIA)/i,
    ''
  );
  if (withoutPrefix.length >= 8 && /^[xX\-_./:]+$/.test(withoutPrefix)) {
    return true;
  }
  return false;
}

function scanLineText(
  text: string,
  lineIndex: number,
  config: DetectorConfig
): PlainSecretMatch[] {
  const results: PlainSecretMatch[] = [];

  for (const def of BUILTIN_PATTERNS) {
    if (!config.patterns[def.id]) {
      continue;
    }
    const regex = new RegExp(def.regex.source, def.regex.flags);
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const valueGroup = def.valueGroup ?? 0;
      const value = match[valueGroup] ?? match[0];
      if (isPlaceholder(value) || isPlaceholder(match[0])) {
        continue;
      }
      const start = match.index ?? 0;
      results.push({
        line: lineIndex,
        startCol: start,
        endCol: start + match[0].length,
        type: def.name,
        confidence: def.confidence,
        message: def.message(match),
      });
    }
  }

  for (const custom of config.customPatterns) {
    if (!custom.pattern) {
      continue;
    }
    try {
      const regex = new RegExp(custom.pattern, 'g');
      let match: RegExpExecArray | null;
      while ((match = regex.exec(text)) !== null) {
        const start = match.index ?? 0;
        results.push({
          line: lineIndex,
          startCol: start,
          endCol: start + match[0].length,
          type: custom.name || 'Custom Pattern',
          confidence: custom.confidence || 'medium',
          message: `Possible ${custom.name || 'secret'} — don't commit this`,
        });
      }
    } catch {
      // invalid custom regex — skip silently
    }
  }

  return results;
}

export function scanPlainText(text: string, config: DetectorConfig): PlainSecretMatch[] {
  if (!config.enabled) {
    return [];
  }
  const lines = text.split(/\r?\n/);
  const matches: PlainSecretMatch[] = [];
  for (let i = 0; i < lines.length; i++) {
    matches.push(...scanLineText(lines[i] ?? '', i, config));
  }
  return dedupePlainMatches(matches);
}

function dedupePlainMatches(matches: PlainSecretMatch[]): PlainSecretMatch[] {
  const seen = new Set<string>();
  return matches.filter((m) => {
    const key = `${m.line}:${m.startCol}:${m.type}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function isEnvFile(filePath: string): boolean {
  const name = filePath.replace(/\\/g, '/').split('/').pop() ?? '';
  return /^\.env(\..+)?$/.test(name);
}
