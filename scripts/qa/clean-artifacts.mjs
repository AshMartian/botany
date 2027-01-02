#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const includeTestResults = args.has('--include-test-results');

const REPO_DISPOSABLE = [
  'playwright-report',
  'blob-report',
  'wiki-build',
  'dist-performance',
  'dist-raised-lake',
  'dist-benchmark',
  'node_modules/.vite',
];

const TMP_PREFIXES = ['terraform-', 'terr-c-', 'tt-pricing-'];
const SHM_PREFIXES = [
  'terraform-',
  'terr-c-',
  'tt-',
  'conveyor-',
  'pioneer-',
  'room-qa.',
  'footprint-evidence',
  'footprint-qa-',
  'harvest-review.',
  'integration-review',
  'integration-final',
  'final-conveyor-',
  'flow-final-',
  'ash-harvest-',
  'ash-colony-',
  'ash-flood-',
  'ash-aim-',
  'playwright-tracing-',
  'playwright-transform-cache-',
];

function isInUse(targetPath) {
  const probe = spawnSync('fuser', [targetPath], { stdio: 'ignore' });
  return probe.status === 0;
}

function listCandidates() {
  const candidates = [];

  for (const rel of REPO_DISPOSABLE) {
    const full = path.join(repoRoot, rel);
    if (fs.existsSync(full)) candidates.push({ path: full, reason: 'repo ephemeral cache/output' });
  }

  for (const entry of fs.readdirSync(repoRoot)) {
    if (entry.startsWith('.vite-')) {
      candidates.push({ path: path.join(repoRoot, entry), reason: 'stale Vite cache' });
    }
  }

  if (includeTestResults) {
    const tr = path.join(repoRoot, 'test-results');
    if (fs.existsSync(tr)) candidates.push({ path: tr, reason: 'Playwright test-results (--include-test-results)' });
  }

  // Stale RAM-backed /tmp and /dev/shm Terraform artifacts (skip anything held open by a live process)
  for (const [rootDir, prefixes, label] of [
    ['/tmp', TMP_PREFIXES, 'stale RAM-backed /tmp artifact'],
    ['/dev/shm', SHM_PREFIXES, 'stale RAM-backed /dev/shm artifact'],
  ]) {
    if (!fs.existsSync(rootDir)) continue;
    for (const entry of fs.readdirSync(rootDir)) {
      if (!prefixes.some((p) => entry.startsWith(p))) continue;
      const full = path.join(rootDir, entry);
      if (isInUse(full)) continue;
      candidates.push({ path: full, reason: label });
    }
  }

  // Stale release scratch dirs older than 2 hours
  const scratchRoot = path.join(
    process.env.TERRAFORM_RELEASE_HOME || '/mnt/sammy/Terraform-Together',
    'scratch'
  );
  if (fs.existsSync(scratchRoot)) {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const entry of fs.readdirSync(scratchRoot)) {
      if (!/^(build\.|qa-)/.test(entry)) continue;
      const full = path.join(scratchRoot, entry);
      try {
        const st = fs.lstatSync(full);
        if (st.mtimeMs < cutoff && !isInUse(full)) {
          candidates.push({ path: full, reason: 'stale disk scratch dir (>2h)' });
        }
      } catch {
        /* Skip racing entry. */
      }
    }
  }

  return candidates;
}

function main() {
  const candidates = listCandidates();
  if (candidates.length === 0) {
    console.log('No disposable artifacts found.');
    return;
  }

  for (const item of candidates) {
    if (apply) {
      fs.rmSync(item.path, { recursive: true, force: true });
      console.log(`REMOVED  ${item.path} (${item.reason})`);
    } else {
      console.log(`DRY-RUN  ${item.path} (${item.reason})`);
    }
  }

  if (!apply) {
    console.log(`\nFound ${candidates.length} disposable item(s). Re-run with --apply to remove.`);
  }
}

main();
