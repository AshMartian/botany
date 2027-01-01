import { lstatSync, mkdtempSync, statfsSync } from 'node:fs';
import path from 'node:path';
import { homedir, hostname } from 'node:os';
import { assertQaAdmission } from './host-resources.mjs';
import { createQaRun, validateQaEvidenceRoot } from './run-storage.mjs';

// Backward-compatible output roots may be long/nested, but must stay on disk.
export function diskEvidenceRoot(value) {
  const absolute = path.resolve(value);
  const homeRelative = path.relative(homedir(), absolute);
  if (
    hostname().split('.')[0].toLowerCase() === 'ashbox' &&
    (homeRelative === '' ||
      (!homeRelative.startsWith('..' + path.sep) &&
        homeRelative !== '..' &&
        !path.isAbsolute(homeRelative)))
  )
    throw Error('Ashbox QA output must stay outside the home drive.');
  let current = path.parse(absolute).root,
    ancestor = current;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const info = lstatSync(current);
      if (info.isSymbolicLink()) throw Error('Symlink QA output: ' + current);
      if (!info.isDirectory()) throw Error('QA output ancestor is not a directory: ' + current);
      ancestor = current;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if ([0x01021994, 0x858458f6].includes(Number(statfsSync(ancestor).type) >>> 0))
    throw Error('QA output must use disk, not RAM-backed storage.');
  return absolute;
}

// Explicit scratch is finished by the enclosing run after browser/server closure.
export function temporaryViteCache({ scratch } = {}) {
  assertQaAdmission();
  let run;
  if (!scratch) {
    run = createQaRun({ task: 'vite-cache', label: 'server' });
    scratch = run.scratch;
  }
  try {
    const base = validateQaEvidenceRoot(path.resolve(scratch));
    const info = lstatSync(base);
    if (!info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077)
      throw Error('Unsafe QA scratch directory: ' + base);
    const cache = mkdtempSync(path.join(base, 'vite-'));
    if (run)
      process.once('exit', (code) => {
        try {
          run.finish(code === 0 ? 'passed' : 'interrupted', { cacheOnly: true });
        } catch (error) {
          console.error('Retaining managed Vite scratch: ' + error.message);
        }
      });
    return cache;
  } catch (error) {
    if (run) {
      try {
        run.finish('failed', { error: error.message });
      } catch {
        /* Retain for managed recovery. */
      }
    }
    throw error;
  }
}
