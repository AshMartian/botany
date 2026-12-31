import { chromium } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../bench/browser.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
const out = process.env.ROBOT_WALK_OUTPUT || '/tmp/robot-walk-audit';
mkdirSync(out, { recursive: true });
const url = process.env.ROBOT_WALK_URL || 'https://ashbox.tailb01c12.ts.net:4175';
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=gl-egl'],
});
try {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    hasTouch: true,
    isMobile: true,
  });
  await installBenchmarkNetwork(context, { url, assets: await fixtureAssets() });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await context.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  const page = await context.newPage();
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url + '/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => {
    const w = window,
      s = w.__GAME_DEBUG__?.getState(),
      p = s?.playerPosition,
      g = p && w.terrainManager?.sampleHeightAtEngine(p.x, p.z);
    return s?.isPlayerSpawned && !s.isWorldLoading && g && Math.abs(p.y - g.y - 0.89) < 0.2;
  });
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(() => {
    const w = window,
      stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s,
      inv = stores.get('inventory');
    w.walkAudit = {
      stores,
      inv,
      foot: w.scene.getMeshByName('playerFoot_' + inv.currentPlayerId),
      body: w.scene.getMeshByName('characterBody_' + inv.currentPlayerId),
      frames: [],
    };
    w.camera.meshHead.rotation.x = 0.45;
  });
  for (const [label, dx, dz] of [
    ['oblique', 3, 7],
    ['northwest', -3, 7],
  ]) {
    const before = await page.evaluate(
      ({ dx, dz }) => {
        const w = window,
          q = w.walkAudit,
          c = w.camera.babylonCamera,
          V = c.position.constructor,
          M = w.scene.getTransformMatrix().constructor,
          engine = w.scene.getEngine(),
          rect = document.querySelector('#canvas').getBoundingClientRect();
        const point = q.foot.position.clone();
        point.x += dx;
        point.z += dz;
        point.y = w.terrainManager.sampleHeightAtEngine(point.x, point.z).y;
        const p = V.Project(
          point,
          M.Identity(),
          w.scene.getTransformMatrix(),
          c.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
        );
        q.frames = [];
        q.start = performance.now();
        q.observer = w.scene.onAfterRenderObservable.add(() => {
          const f = q.stores.get('player').getPlayer(q.inv.currentPlayerId).move.forward;
          q.frames.push({
            ms: performance.now() - q.start,
            p: q.foot.position.asArray(),
            yaw: q.body.rotation.y,
            forward: { ...f },
          });
        });
        return {
          point: point.asArray(),
          start: q.foot.position.asArray(),
          screen: {
            x: rect.left + (p.x * rect.width) / engine.getRenderWidth(),
            y: rect.top + (p.y * rect.height) / engine.getRenderHeight(),
          },
          regolith: q.inv.getItemById('regolith')?.quantity ?? 0,
          excavation: JSON.stringify(q.stores.get('production').data.excavation ?? null),
        };
      },
      { dx, dz }
    );
    await page.touchscreen.tap(before.screen.x, before.screen.y);
    let failure = '';
    try {
      await page.waitForFunction(
        () => {
          const q = window.walkAudit;
          return (
            q.frames.some((f) => f.forward.isMoving) &&
            q.frames.length > 10 &&
            !q.frames.at(-1).forward.isMoving
          );
        },
        null,
        { timeout: 15000 }
      );
    } catch (e) {
      failure = String(e).split('\n')[0];
    }
    const after = await page.evaluate(() => {
      const w = window,
        q = w.walkAudit;
      w.scene.onAfterRenderObservable.remove(q.observer);
      return {
        frames: q.frames,
        regolith: q.inv.getItemById('regolith')?.quantity ?? 0,
        excavation: JSON.stringify(q.stores.get('production').data.excavation ?? null),
        end: q.foot.position.asArray(),
      };
    });
    const cdp = await context.newCDPSession(page),
      shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(`${out}/${label}.png`, Buffer.from(shot.data, 'base64'));
    await cdp.detach();
    let path = 0;
    for (let i = 1; i < after.frames.length; i++)
      path += Math.hypot(
        after.frames[i].p[0] - after.frames[i - 1].p[0],
        after.frames[i].p[2] - after.frames[i - 1].p[2]
      );
    const chord = Math.hypot(after.end[0] - before.start[0], after.end[2] - before.start[2]);
    const result = {
      label,
      setup:
        'Flat RAW engineering fixture; actual one-finger world tap and ordinary navigation/collision. No direct actor movement or action dispatch.',
      touches: 1,
      before,
      after,
      failure,
      path,
      chord,
      pathToChord: chord ? path / chord : null,
      errors,
    };
    writeFileSync(`${out}/${label}.json`, JSON.stringify(result, null, 2));
    console.log(
      JSON.stringify({
        label,
        failure,
        pathToChord: result.pathToChord,
        regolithUnchanged: before.regolith === after.regolith,
        terrainUnchanged: before.excavation === after.excavation,
      })
    );
  }
} finally {
  await browser.close();
}
