import * as fs from 'fs';
import * as path from 'path';
import { scanPlainText, DetectorConfig } from '../detector-core';
import { fakeSecretsEnv, fakeSecretsTs } from './fixtures';

const DEFAULT_CONFIG: DetectorConfig = {
  enabled: true,
  patterns: {
    awsAccessKey: true,
    awsSecretKey: true,
    stripe: true,
    github: true,
    googleApi: true,
    openai: true,
    anthropic: true,
    slack: true,
    genericAssignment: true,
    privateKey: true,
    trackedEnvFile: true,
  },
  customPatterns: [],
  ignorePaths: [],
};

interface TestCase {
  label: string;
  text: string;
  expectTypes: string[];
  mustNotContain?: string[];
}

const samplesDir = path.join(__dirname, '../../test-samples');

const cases: TestCase[] = [
  {
    label: 'fake-secrets.env',
    text: fakeSecretsEnv,
    expectTypes: [
      'AWS Access Key',
      'AWS Secret Key',
      'Stripe Key',
      'GitHub Token',
      'Google API Key',
      'OpenAI API Key',
      'Anthropic API Key',
      'Slack Token',
      'Generic Secret Assignment',
      'Private Key',
    ],
  },
  {
    label: 'placeholders.env',
    text: fs.readFileSync(path.join(samplesDir, 'placeholders.env'), 'utf-8'),
    expectTypes: [],
    mustNotContain: ['AWS Access Key', 'Stripe Key', 'OpenAI API Key', 'Generic Secret Assignment'],
  },
  {
    label: 'fake-secrets.ts',
    text: fakeSecretsTs,
    expectTypes: ['AWS Access Key', 'Stripe Key', 'Private Key'],
  },
];

let passed = 0;
let failed = 0;

for (const tc of cases) {
  const matches = scanPlainText(tc.text, DEFAULT_CONFIG);
  const foundTypes = [...new Set(matches.map((m) => m.type))];

  let ok = true;
  for (const expected of tc.expectTypes) {
    if (!foundTypes.includes(expected)) {
      console.error(`FAIL [${tc.label}]: missing expected type "${expected}"`);
      console.error(`  Found: ${foundTypes.join(', ') || '(none)'}`);
      ok = false;
    }
  }

  if (tc.mustNotContain) {
    for (const forbidden of tc.mustNotContain) {
      if (foundTypes.includes(forbidden)) {
        console.error(`FAIL [${tc.label}]: false positive "${forbidden}"`);
        ok = false;
      }
    }
  }

  if (ok) {
    console.log(`PASS [${tc.label}]: ${foundTypes.length} type(s) — ${foundTypes.join(', ') || 'clean'}`);
    passed++;
  } else {
    failed++;
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
