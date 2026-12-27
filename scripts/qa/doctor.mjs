import fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { chromium } from '@playwright/test';
const checks = [];
async function check(id, fn) {
  try {
    checks.push({ id, result: 'pass', observed: await fn() });
  } catch (e) {
    checks.push({ id, result: 'fail', error: String(e) });
  }
}
await check('node', () => {
  if (Number(process.versions.node.split('.')[0]) < 18) throw Error('Node18+ required');
  return process.version;
});
for (const [id, cmd, args] of [
  ['chromium', '/usr/bin/chromium-browser', ['--version']],
  ['ffmpeg', 'ffmpeg', ['-version']],
  ['ffprobe', 'ffprobe', ['-version']],
])
  await check(id, () => execFileSync(cmd, args, { encoding: 'utf8' }).split('\n')[0]);
await check('clip-encoder', () => {
  const list = execFileSync('ffmpeg', ['-hide_banner', '-encoders'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (!list.includes('libopenh264'))
    throw Error('libopenh264 encoder required for audit MP4 clips');
  return 'libopenh264';
});
await check('webgl2', async () => {
  const b = await chromium.launch({
    executablePath: '/usr/bin/chromium-browser',
    headless: true,
    args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'],
  });
  try {
    const p = await b.newPage();
    return await p.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) throw Error('WebGL2 unavailable');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        version: gl.getParameter(gl.VERSION),
      };
    });
  } finally {
    await b.close();
  }
});
if (process.argv[2])
  await check('input-save', async () => {
    const save = JSON.parse(await fs.readFile(process.argv[2], 'utf8'));
    if (!Array.isArray(save.origins) || !save.origins.some((o) => o.indexedDB?.length))
      throw Error('Expected Playwright storage state including IndexedDB');
    return {
      origins: save.origins.map((o) => ({ origin: o.origin, indexedDB: !!o.indexedDB?.length })),
    };
  });
console.log(JSON.stringify({ ready: checks.every((c) => c.result === 'pass'), checks }, null, 2));
if (checks.some((c) => c.result === 'fail')) process.exitCode = 1;
