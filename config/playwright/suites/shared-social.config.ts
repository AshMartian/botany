import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { defineConfig } from '@playwright/test';
import shared from '../shared-colony.config';
// Keep this admitted run's optimizer and disposable browser profiles on disk.
const scratch =
  process.env.SHARED_SOCIAL_QA_TMP ||
  (existsSync('/mnt/TeeBee/agent-sandboxes')
    ? '/mnt/TeeBee/agent-sandboxes/qa-ms'
    : join(tmpdir(), 'terraform-social'));
mkdirSync(scratch, { recursive: true });
process.env.TMPDIR = scratch;
const git = (args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const changed = [
  ...new Set([
    ...git(['diff', '--name-only', 'HEAD']).split('\n'),
    ...git(['ls-files', '--others', '--exclude-standard']).split('\n'),
  ]),
].filter(Boolean);
const evidence = resolve('playtest-results/multiplayer-social-control');
mkdirSync(evidence, { recursive: true });
writeFileSync(
  resolve(evidence, `browser-source-${Date.now()}.json`),
  JSON.stringify(
    {
      revision: git(['rev-parse', 'HEAD']),
      dirty: !!git(['status', '--porcelain']),
      files: Object.fromEntries(
        changed.map((file) => [
          file,
          existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : null,
        ])
      ),
    },
    null,
    2
  )
);
export default defineConfig({
  ...shared,
  testDir: '../../../tests/e2e',
  outputDir: '../../../test-results/shared-social',
  maxFailures: 1,
  testMatch: ['shared-social.spec.ts'],
});
