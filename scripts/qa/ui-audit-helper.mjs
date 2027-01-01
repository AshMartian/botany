import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
/** Reuse the game's rendered UI inventory and trusted-input counter in one-owner trials. */
export async function uiAuditHelper() {
  const source = await readFile('tests/e2e/helpers/uiAudit.ts', 'utf8');
  const result = await transform(source, { loader: 'ts', format: 'esm', target: 'es2022' });
  return import('data:text/javascript;base64,' + Buffer.from(result.code).toString('base64'));
}
