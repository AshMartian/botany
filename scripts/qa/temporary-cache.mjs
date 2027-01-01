import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertQaAdmission } from './host-resources.mjs';

// Each QA server gets its own optimizer. Evidence directories should only hold results.
export function temporaryViteCache() {
  assertQaAdmission();
  const uid = process.getuid?.();
  const base = path.join(tmpdir(), `terraform-vite-${uid ?? 'local'}`);
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const stat = lstatSync(base);
  if (!stat.isDirectory() || (uid != null && (stat.uid !== uid || (stat.mode & 0o077))))
    throw new Error(`Unsafe QA cache directory: ${base}`);

  // Recover after a crash or SIGKILL. A reused or inaccessible PID is left alone.
  for (const dir of readdirSync(base, { withFileTypes: true })) {
    const match = /^vite-([1-9]\d{0,8})-[a-zA-Z0-9]{6}$/.exec(dir.name);
    if (!match || !dir.isDirectory()) continue;
    try {
      process.kill(Number(match[1]), 0);
    } catch (error) {
      if (error.code === 'ESRCH') rmSync(path.join(base, dir.name), { recursive: true, force: true });
    }
  }
  const cache = mkdtempSync(path.join(base, `vite-${process.pid}-`));
  process.once('exit', () => rmSync(cache, { recursive: true, force: true }));
  return cache;
}
