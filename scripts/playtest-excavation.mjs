#!/usr/bin/env node
/** Normal-input excavation acceptance. Module access below only observes state. */
import { chromium } from '@playwright/test';
import { createServer, loadEnv } from 'vite';
import fs from 'node:fs/promises';
import path from 'node:path';
import { temporaryViteCache } from './qa/temporary-cache.mjs';
import crypto from 'node:crypto';
const args = Object.fromEntries(process.argv.slice(2).map((s) => s.replace(/^--/, '').split('=')));
const root = path.resolve(args.root || '.'),
  out = path.resolve('playtest-results/excavation', args.label || 'fresh');
await fs.mkdir(out, { recursive: true });
if (await fs.stat(path.join(out, 'report.json')).catch(() => null))
  throw Error('Choose a new evidence label.');
const server = await createServer({
  root,
  define: {
    'import.meta.env.VUE_APP_RESOURCES_PATH': JSON.stringify(
      loadEnv('development', root, 'VUE_APP_').VUE_APP_RESOURCES_PATH || '/resources/'
    ),
  },
  configFile: path.join(root, 'vite.config.js'),
  cacheDir: temporaryViteCache(),
  server: { host: '127.0.0.1', port: 4184, strictPort: true },
  logLevel: 'warn',
});
await server.listen();
const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium-browser',
  headless: true,
  handleSIGTERM: false,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=gl-egl',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
  ],
});
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: path.join(out, 'video'), size: { width: 1280, height: 800 } },
});
const page = await context.newPage();
page.setDefaultTimeout(20000);
const report = {
  runtimeRoot: root,
  frozenRuntime: root !== process.cwd(),
  runnerSha256: crypto
    .createHash('sha256')
    .update(await fs.readFile('scripts/playtest-excavation.mjs'))
    .digest('hex'),
  inputMode: 'normal keyboard/pointer/UI; read-only module observations',
  clockMode: 'real time',
  errors: [],
  milestones: [],
  assertions: [],
  sourceHashes: {},
};
await fs.copyFile('scripts/playtest-excavation.mjs', path.join(out, 'runner.mjs'));
async function hashTree(dir) {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await hashTree(p);
    else
      report.sourceHashes[path.relative(root, p)] = crypto
        .createHash('sha256')
        .update(await fs.readFile(p))
        .digest('hex');
  }
}
await hashTree(path.join(root, 'src'));
page.on('pageerror', (e) => {
  report.errors.push(e.message);
  console.error('Browser error:', e.message);
});
async function state() {
  return page.evaluate(async () => {
    const { useProductionStore } = await import('/src/stores/productionStore.ts');
    const { useInventoryStore } = await import('/src/stores/inventoryStore.ts');
    const { useExcavationToolStore } = await import('/src/stores/excavationToolStore.ts');
    const { usePlayerStore } = await import('/src/stores/playerStore.ts');
    const World = (await import('/src/models/terrain/WorldManager.ts')).default;
    const p = useProductionStore(),
      inv = useInventoryStore(),
      player = usePlayerStore(),
      foot = window.scene.getMeshByName('playerFoot_' + player.selfPlayerId);
    return {
      excavation: JSON.parse(JSON.stringify(p.data.excavation ?? null)),
      items: inv.items.map((i) => ({ id: i.id, quantity: i.quantity })),
      tool: JSON.parse(JSON.stringify(useExcavationToolStore().$state)),
      message: p.message,
      foot: { x: foot.position.x, y: foot.position.y, z: foot.position.z },
      origin: World.getGlobalPlayerPosition().asArray(),
      interactions: player.interactions,
      meshes: window.scene.meshes
        .filter((m) => m.metadata?.volumetricTerrain)
        .map((m) => ({
          name: m.name,
          position: m.position.asArray(),
          vertices: m.getTotalVertices(),
          indices: m.getTotalIndices(),
        })),
      camera: window.scene.activeCamera.position.asArray(),
    };
  });
}
async function snap(name) {
  const s = await state();
  report.milestones.push({ name, ...s });
  await page.screenshot({ path: path.join(out, name + '.png') });
  await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    name,
    JSON.stringify({
      removed: s.excavation?.removedVolume,
      foot: s.foot,
      items: s.items,
      message: s.message,
      meshes: s.meshes.length,
    })
  );
  return s;
}
function check(id, okay, details) {
  report.assertions.push({ id, pass: !!okay, details });
  if (!okay) throw Error(id + ': ' + JSON.stringify(details));
}
async function lock() {
  await page.locator('#canvas').focus();
  if (!(await page.evaluate(() => !!document.pointerLockElement))) {
    await page.locator('#canvas').click({ position: { x: 640, y: 400 } });
    await page.waitForFunction(() => !!document.pointerLockElement);
  }
}
async function aim(yaw, pitch) {
  await lock();
  for (let i = 0; i < 4; i++) {
    await page.evaluate(
      ({ yaw, pitch }) => {
        const head = window.scene.meshes.find((m) => m.name.startsWith('playerHead_')),
          foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
        const delta = Math.atan2(Math.sin(yaw - foot.rotation.y), Math.cos(yaw - foot.rotation.y)),
          scale = 0.004 * (window.average || 1);
        window.dispatchEvent(
          new PointerEvent('pointermove', {
            movementX: delta / scale,
            movementY: (pitch - head.rotation.x) / scale,
          })
        );
      },
      { yaw, pitch }
    );
    await page.waitForTimeout(180);
  }
}
async function dig() {
  const before = await state();
  const ready = before.excavation?.manualReadyAt ?? 0;
  if (ready > Date.now()) await page.waitForTimeout(ready - Date.now() + 100);
  await page.keyboard.press('KeyF');
  await page.waitForFunction(
    async (old) => {
      const p = (await import('/src/stores/productionStore.ts')).useProductionStore();
      return (p.data.excavation?.removedVolume ?? 0) > old;
    },
    before.excavation?.removedVolume ?? 0,
    { timeout: 15000 }
  );
  await page.waitForTimeout(500);
}
async function aimPoint(point) {
  for (let i = 0; i < 4; i++) {
    const view = await page.evaluate((point) => {
      const camera = window.scene.activeCamera,
        origin = camera.globalPosition;
      const head = window.scene.meshes.find((m) => m.name.startsWith('playerHead_'));
      const foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
      const yaw = Math.atan2(point.x - origin.x, point.z - origin.z);
      const pitch = Math.atan2(
        origin.y - point.y,
        Math.hypot(point.x - origin.x, point.z - origin.z)
      );
      return {
        yaw:
          foot.rotation.y +
          Math.atan2(Math.sin(yaw - camera.rotation.y), Math.cos(yaw - camera.rotation.y)),
        pitch: head.rotation.x + pitch - camera.rotation.x,
      };
    }, point);
    await aim(view.yaw, view.pitch);
  }
}
try {
  console.log('Loading fresh game');
  await page.goto('http://127.0.0.1:4184/?quality=low', {
    waitUntil: 'domcontentloaded',
    timeout: 90000,
  });
  await page.locator('.play .button').first().click();
  console.log('Waiting for spawn');
  await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned, null, {
    timeout: 90000,
  });
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.waitForTimeout(1200);
  await snap('01-fresh-save');
  await page.keyboard.press('KeyT');
  await page.getByRole('switch', { name: '3D auger mode' }).waitFor();
  await page.getByRole('switch', { name: '3D auger mode' }).scrollIntoViewIfNeeded();
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="excavation-enable"]').disabled
  );
  await page.getByRole('switch', { name: '3D auger mode' }).click();
  await page.screenshot({ path: path.join(out, '02-auger-controls.png') });
  await page.keyboard.press('Escape');
  await aim(0, 0.65);
  await dig();
  const first = await snap('03-physical-entrance');
  check(
    'normal-input-changes-solid-and-inventory',
    first.excavation?.removedVolume > 0 &&
      first.meshes.length > 0 &&
      first.items.some((i) => i.id === 'regolith' && i.quantity > 0),
    first.message
  );
  const beforeCooldown = JSON.stringify(first.excavation);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(300);
  check(
    'scoop-cooldown-does-not-double-grant',
    JSON.stringify((await state()).excavation) === beforeCooldown
  );
  // Walk into the opening using the normal character collider, then aim below its rim.
  await aim(0, 0.5);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(650);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(1000);
  await aim(0, 0.7);
  await dig();
  const second = await snap('04-deeper-workface');
  check(
    'second-cut-extends-persisted-rock',
    second.excavation.removedVolume > first.excavation.removedVolume
  );
  let finalCut = second;
  for (let step = 0; step < 3; step++) {
    await aim(0, 0.95);
    await dig();
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(320);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(750);
    finalCut = await snap(`05-descend-${step + 1}`);
  }
  for (let step = 0; step < 2; step++) {
    const foot = (await state()).foot;
    await aimPoint({ x: foot.x, y: foot.y + 0.2, z: foot.z + 3 });
    await dig();
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(400);
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(750);
  }
  finalCut = await snap('06-horizontal-workface');
  const cavity = await page.evaluate(() => {
    const scene = window.scene,
      foot = scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
    const V = scene.activeCamera.position.constructor,
      R = scene.activeCamera.getForwardRay().constructor;
    const head = scene.meshes.find((m) => m.name.startsWith('playerHead_')).position.clone();
    const ceiling = scene.pickWithRay(new R(head, V.Up(), 6), (m) => m.metadata?.volumetricTerrain);
    const surface = window.terrainManager.sampleHeightAtEngine(foot.position.x, foot.position.z)?.y;
    return {
      headY: head.y,
      surface,
      ceiling: ceiling?.hit ? ceiling.pickedPoint.y : null,
      cameraY: scene.activeCamera.position.y,
    };
  });
  check('entered-below-surface', cavity.surface - cavity.headY > 0.3, cavity);
  check('retained-solid-ceiling', cavity.ceiling !== null && cavity.ceiling > cavity.headY, cavity);
  await context.storageState({ path: path.join(out, 'save-before-reload.json'), indexedDB: true });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned, null, {
    timeout: 90000,
  });
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.waitForTimeout(1600);
  const reloaded = await snap('07-reloaded-geometry');
  check(
    'reload-retains-cuts-and-yield',
    JSON.stringify(reloaded.excavation) === JSON.stringify(finalCut.excavation) &&
      JSON.stringify(reloaded.items) === JSON.stringify(finalCut.items) &&
      reloaded.meshes.length === finalCut.meshes.length
  );
  check('no-browser-errors', report.errors.length === 0, report.errors);
  report.passed = true;
} catch (error) {
  report.failure = String(error?.stack || error);
  console.error(report.failure);
  try {
    await snap('failure');
  } catch {}
} finally {
  await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  await context
    .storageState({ path: path.join(out, 'save.json'), indexedDB: true })
    .catch(() => {});
  await context.close();
  await browser.close();
  await server.close();
}
if (!report.passed) process.exitCode = 1;
