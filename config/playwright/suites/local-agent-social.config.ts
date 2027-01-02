import { defineConfig } from '@playwright/test';
import { lstatSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import shared from '../shared-colony.config';
import { assertQaAdmission } from '../../../scripts/qa/host-resources.mjs';

// One admitted source run; never reuse a live colony server or another port.
assertQaAdmission();
if (process.env.SHARED_COLONY_QA_PORT && process.env.SHARED_COLONY_QA_PORT !== '4910')
  throw Error('Local-agent social acceptance owns only isolated port4910.');
process.env.SHARED_COLONY_QA_PORT = '4910';
const scratch = '/mnt/TeeBee/agent-sandboxes/qa-las';
mkdirSync(scratch, { recursive: true, mode: 0o700 });
const owner = lstatSync(scratch);
if (!owner.isDirectory() || owner.isSymbolicLink() || owner.uid !== process.getuid?.() || (owner.mode & 0o077))
  throw Error('Local-agent social scratch must be an owned private disk directory.');
// Short disk path avoids Chromium SingletonSocket's Unix-path limit.
process.env.TMPDIR = scratch;
const runId = process.env.TERRAFORM_LOCAL_AGENT_SOCIAL_RUN_ID ||= randomUUID();
if (!/^[a-f0-9-]{36}$/.test(runId)) throw Error('Use a UUID run ID for unique retained evidence.');

export default defineConfig({
  ...shared,
  testDir: '../../../tests/e2e',
  testMatch: 'local-agent-social.spec.ts',
  timeout: 480_000,
  globalTimeout: 600_000,
  maxFailures: 1,
  retries: 0,
  workers: 1,
  outputDir: `../../../playtest-results/local-agent-social/${runId}`,
  projects: [{ name: 'local-agent-social-desktop' }],
  // The test explicitly records BOTH independent contexts, including success.
  use: { ...shared.use, trace: 'on', video: 'on', screenshot: 'on' },
});
