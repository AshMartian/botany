// @vitest-environment node
import { expect, test } from 'vitest';
import { build } from 'esbuild';
import path from 'node:path';

async function inspectorImports(development: boolean) {
  const result = await build({
    entryPoints: ['src/models/scene/DevMode.ts'],
    bundle: true,
    write: false,
    minify: true,
    format: 'esm',
    metafile: true,
    alias: { '@': path.resolve('src') },
    define: { 'import.meta.env.DEV': String(development) },
    external: ['@babylonjs/inspector', '@babylonjs/node-editor'],
  });
  return Object.values(result.metafile.outputs).flatMap((output) => output.imports);
}
// Static inspector/editor imports leak their editor dependency trees even when nobody opens dev mode.
test('the production artifact has no inspector or node-editor dependency', async () => {
  expect(await inspectorImports(false)).toEqual([]);
});
test('the development artifact loads the inspector only as a dynamic import', async () => {
  expect(await inspectorImports(true)).toEqual([
    expect.objectContaining({ path: '@babylonjs/inspector', kind: 'dynamic-import' }),
  ]);
});
