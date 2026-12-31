#!/usr/bin/env node
// A real QA game client, bounded in lifetime. It observes; it does not invent player actions.
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
const options = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const match = /^--([\w-]+)=(.+)$/.exec(arg);
    if (!match) throw Error('Use --url=... --code=... --minutes=120 --output=/absolute/path');
    return [match[1], match[2]];
  })
);
const url = options.url || 'https://ashbox.tailb01c12.ts.net:4175/';
const output = path.resolve(options.output || 'playtest-results/shared-live');
const profile =
  options.profile || path.join(homedir(), '.local/share/terraform-colonies/qa-browser');
const minutes = Number(options.minutes || 120);
if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 1440)
  throw Error('Minutes must be between 0 and 1440.');
await mkdir(output, { recursive: true });
const context = await chromium.launchPersistentContext(profile, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=gl-egl',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ],
});
const page = context.pages()[0] || (await context.newPage());
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await context.close();
  process.exit();
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    void stop();
  });
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.getByRole('button', { name: /play with friends/i }).click();
  await page.getByLabel('Your callsign').fill('QA explorer');
  if (options.code) await page.getByLabel('Join code').fill(options.code);
  await page
    .getByRole('button', { name: options.code ? 'Join colony' : 'Create colony', exact: true })
    .click({ noWaitAfter: true });
  await page.waitForURL(/colony=/, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForFunction(
    () => {
      const state = window.__GAME_DEBUG__?.getState();
      return state?.isPlayerSpawned && !state.isWorldLoading && state.loadedChunkCount > 0;
    },
    null,
    { timeout: 180_000 }
  );
  const code = new URL(page.url()).searchParams.get('colony');
  const joinUrl = new URL(url);
  joinUrl.searchParams.set('colony', code);
  const build = await (await page.request.get(new URL('build-info.json', url).href)).json();
  const report = {
    code,
    url: joinUrl.href,
    build,
    started: new Date().toISOString(),
    ends: new Date(Date.now() + minutes * 60_000).toISOString(),
    role: 'Connected QA observer; no autonomous actions.',
  };
  await writeFile(path.join(output, 'session.json'), JSON.stringify(report, null, 2) + '\n');
  await page.screenshot({ path: path.join(output, 'colony.png') });
  console.log(JSON.stringify(report));
  page.once('crash', () => {
    console.error('QA client crashed.');
    void stop();
  });
  setTimeout(() => {
    void stop();
  }, minutes * 60_000);
  // Keep the real client open for the user's visit, while bounding its lifetime.
  await new Promise((resolve) => context.once('close', resolve));
} catch (error) {
  await context.close();
  throw error;
}
