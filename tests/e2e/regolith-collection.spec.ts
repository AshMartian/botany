import { countUiClicks } from './helpers/uiAudit';
import { collectionMotion } from '../../src/models/common/character/ActionMotion';
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { ready, failureState, seedLegacyTerrainLocation } from './helpers/excavatorReview';

test.afterEach(async ({ page }, info) => failureState(page, info));

// Native RAW grid and one shovel are engineering fixtures. Actual targeting,
// key/touch actions, mounted tool contact, mesh edits and saves are not mocked.
async function aimPhysicalSurface(page: Page, tool: string) {
  const samples: unknown[] = [];
  const startPitch = tool === 'hand' ? 0.7 : 0.35;
  const initialYaw = await page.evaluate(() => (window as any).camera.meshHead.rotation.y);
  // Native cap slopes are real terrain, not the flat RAW fixture. Look around
  // for supported ground instead of requiring a downhill target to be reachable.
  for (const yawOffset of [0, Math.PI / 2, -Math.PI / 2, Math.PI]) {
    await page.evaluate((yaw) => {
      const head = (window as any).camera.meshHead;
      head.rotation.y = yaw;
      window.scene.getMeshByName(head.name.replace('playerHead_', 'playerFoot_'))!.rotation.y = yaw;
    }, initialYaw + yawOffset);
    for (let i = 0; startPitch + i * 0.025 <= 1.501; i++) {
      await page.evaluate(
        (pitch) => ((window as any).camera.meshHead.rotation.x = pitch),
        startPitch + i * 0.025
      );
      await page.waitForTimeout(100);
      const aim = await page.evaluate((tool) => {
        const w = window as any,
          ray = w.camera.babylonCamera.getForwardRay(12);
        const hit = w.terrainManager.raycastTerrainFast(ray, 12);
        const p = w.__GAME_DEBUG__.getState().playerPosition;
        return (
          hit?.point && {
            distance: Math.hypot(hit.point.x - p.x, hit.point.z - p.z),
            point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
            offered: (
              document.querySelector('#app') as any
            ).__vue_app__.config.globalProperties.$pinia._s
              .get('player')
              .interactions.some((a: any) =>
                (tool === 'hand' ? /^Collect Regolith/ : /^Dig/).test(a.text)
              ),
          }
        );
      }, tool);
      samples.push({ yawOffset, pitch: startPitch + i * 0.025, aim });
      if (
        aim &&
        aim.offered &&
        aim.distance >= (tool === 'hand' ? 0.45 : 0.85) &&
        aim.distance <= (tool === 'hand' ? collectionMotion.reachM - 0.01 : 1.25)
      )
        return { ...aim, yawOffset };
    }
  }
  throw Error(
    'The rendered camera ray must reach native ground within physical ' +
      tool +
      ' reach: ' +
      JSON.stringify(samples)
  );
}

for (const scenario of [
  { title: 'inside a patch', boundary: false },
  { title: 'across a four-patch corner', boundary: true },
  { title: 'on the north cap', boundary: false, pole: 'north' },
  { title: 'on the south cap', boundary: false, pole: 'south' },
])
  test(`Terr-A hand and shovel collection ${scenario.title} change ground and survive reload`, async ({
    page,
  }, info) => {
    const boundary = scenario.boundary;
    const pole = 'pole' in scenario ? scenario.pole : undefined;
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const raw = Buffer.alloc(128 * 128 * 2);
    for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
    await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
      r.fulfill({ body: raw, contentType: 'application/octet-stream' })
    );
    if (!boundary && !pole) await seedLegacyTerrainLocation(page);
    if (boundary || pole)
      await page.addInitScript((pole) => {
        if (!localStorage.getItem('playerGlobalPosition'))
          localStorage.setItem(
            'playerGlobalPosition',
            JSON.stringify({
              position: pole
                ? { x: 1000 / 18432, z: (pole === 'north' ? 64 : 9152) / 9216 }
                : { x: 3840.5 / 18432, z: 3838.4 / 9216 },
              timestamp: Date.now(),
            })
          );
      }, pole);
    await page.goto('/?quality=' + (info.project.use.hasTouch ? 'low' : 'balanced'));
    if (info.project.use.hasTouch) await page.getByRole('button', { name: /^play/i }).first().tap();
    else await page.getByRole('button', { name: /^play/i }).first().click();
    await ready(page);
    await page.waitForFunction(() => {
      const s = (window as any).__GAME_DEBUG__.getState(),
        p = s.playerPosition;
      const ground = p && window.terrainManager!.sampleHeightAtEngine(p.x, p.z)?.y;
      return ground !== undefined && Math.abs(p.y - ground - 0.89) < 0.2;
    });
    await page.evaluate(async () => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const inv = stores.get('inventory');
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('shovel'));
      await inv.moveItem(inv.currentPlayerId, inv.getItemById('shovel').stackId, {
        type: 'hotbar',
        index: 0,
      });
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('pickaxe'));
      await inv.moveItem(inv.currentPlayerId, inv.getItemById('pickaxe').stackId, {
        type: 'hotbar',
        index: 1,
      });
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('jetpack'));
      await inv.equipItem(inv.currentPlayerId, inv.getItemById('jetpack').stackId);
      const p = stores.get('production').data;
      (window as any).__regolithReview = {
        stores,
        baseline: JSON.parse(
          JSON.stringify({
            excavation: p.excavation ?? null,
            ore: p.ore ?? null,
            spent: p.groundSpent,
            capacity: p.groundCapacity,
          })
        ),
        phases: [],
      };
    });
    // Equipping the fixture jetpack/tools can compile new actor materials.
    // Do not dispatch a measured input while that fixture is still mounting.
    await ready(page);
    const clickCounter = await countUiClicks(page);
    if (info.project.use.hasTouch) {
      const geometry = await page.evaluate(() => {
        const bar = document
            .querySelector('.hotbar-container:not(.inventory-mode)')!
            .getBoundingClientRect(),
          status = document.querySelector('.gear-status')!.getBoundingClientRect(),
          xp = document.querySelector('[data-testid="xp-bar"]')!.getBoundingClientRect();
        return { bar: bar.toJSON(), status: status.toJSON(), xp: xp.toJSON() };
      });
      fs.writeFileSync(
        info.outputPath('touch-hud-clearance.json'),
        JSON.stringify(geometry, null, 2)
      );
      expect(geometry.status.bottom).toBeLessThanOrEqual(geometry.bar.top - 4);
      expect(geometry.bar.right).toBeLessThanOrEqual(geometry.xp.left - 4);
    }
    const empty = page.getByRole('button', { name: 'Empty hands (0)', exact: true });
    const initialTarget = await empty.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { bounds: r.toJSON(), centerHit: hit === el || (!!hit && el.contains(hit)) };
    });
    fs.writeFileSync(
      info.outputPath('empty-hands-target.json'),
      JSON.stringify(initialTarget, null, 2)
    );
    expect(initialTarget.centerHit).toBe(true);
    if (info.project.use.hasTouch) await empty.tap({ timeout: 10000 });
    else await empty.click();
    for (const tool of ['hand', 'shovel']) {
      if (tool === 'shovel') {
        const slot = page.locator(
          '.hotbar-container:not(.inventory-mode) [data-inventory-index="0"]'
        );
        if (info.project.use.hasTouch) await slot.tap();
        else await slot.click();
        await expect
          .poll(() =>
            page.evaluate(
              () => (window as any).__regolithReview.stores.get('inventory').loadout.hand?.id
            )
          )
          .toBe('shovel');
      }
      const aim = await aimPhysicalSurface(page, tool);
      fs.writeFileSync(info.outputPath(`${tool}-aim.json`), JSON.stringify(aim, null, 2));
      await expect
        .poll(() =>
          page.evaluate(() =>
            (window as any).__regolithReview.stores
              .get('player')
              .interactions.map((a: any) => a.text)
              .join('|')
          )
        )
        .toMatch(tool === 'hand' ? /Collect Regolith/ : /Dig.*\+1/);
      if (tool === 'hand') {
        const capacity = await page.evaluate(() => {
          const inv = (window as any).__regolithReview.stores.get('inventory');
          const old = inv.maxInventorySize;
          inv.maxInventorySize = 0;
          return old;
        });
        await expect
          .poll(() =>
            page.evaluate(() =>
              (window as any).__regolithReview.stores
                .get('player')
                .interactions.map((a: any) => a.text)
                .join('|')
            )
          )
          .toContain('Inventory full');
        await page.screenshot({ path: info.outputPath('hand-full-pack.png') });
        const beforeCount = await count(page);
        if (info.project.use.hasTouch) {
          const r = await page.getByRole('button', { name: /^Inventory full/ }).boundingBox();
          expect(r).not.toBeNull();
          await page.touchscreen.tap(r!.x + r!.width / 2, r!.y + r!.height / 2);
        } else await page.keyboard.press('KeyF');
        expect(await count(page)).toBe(beforeCount);
        await page.evaluate(
          (value) =>
            ((window as any).__regolithReview.stores.get('inventory').maxInventorySize = value),
          capacity
        );
        await expect
          .poll(() =>
            page.evaluate(() =>
              (window as any).__regolithReview.stores
                .get('player')
                .interactions.map((a: any) => a.text)
                .join('|')
            )
          )
          .toContain('Collect Regolith');
      }
      if (tool === 'shovel') {
        const title = page.locator('.tool-overlay .tool-title');
        if ((await title.getAttribute('aria-expanded')) !== 'true') {
          if (info.project.use.hasTouch) await title.tap();
          else await title.click();
        }
        await expect(page.locator('.tool-overlay .choices button')).toHaveCount(4);
        for (const mode of ['Dig', 'Raise', 'Flatten', 'Smooth'])
          await expect(
            page.locator('.tool-overlay').getByRole('button', { name: mode, exact: true })
          ).toBeVisible();
        const smooth = page
          .locator('.tool-overlay')
          .getByRole('button', { name: 'Smooth', exact: true });
        const dig = page.locator('.tool-overlay').getByRole('button', { name: 'Dig', exact: true });
        if (info.project.use.hasTouch) {
          await smooth.tap();
          await dig.tap();
        } else {
          await smooth.click();
          await dig.click();
        }
        await expect(dig).toHaveAttribute('aria-pressed', 'true');
        await page.screenshot({ path: info.outputPath('shovel-modes.png') });
      }
      const controls = await page.locator('button').evaluateAll((nodes) =>
        nodes
          .filter(
            (el) =>
              /^(Collect|Dig|Raise|Flatten|Smooth|Inventory full)/.test(
                (el.getAttribute('aria-label') || el.textContent || '').trim()
              ) && el.getBoundingClientRect().width > 0
          )
          .map((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return {
              text: el.textContent?.trim(),
              disabled: (el as HTMLButtonElement).disabled,
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              centerHit: !!hit && (hit === el || el.contains(hit)),
            };
          })
      );
      fs.writeFileSync(info.outputPath(`${tool}-controls.json`), JSON.stringify(controls, null, 2));
      if (info.project.use.hasTouch)
        for (const c of controls) {
          expect(c.width).toBeGreaterThanOrEqual(44);
          expect(c.height).toBeGreaterThanOrEqual(44);
          expect(c.centerHit).toBe(true);
        }
      await page.waitForTimeout(800);
      await page.evaluate(() => {
        const root = document.querySelector('[data-testid="reward-flare"]')!;
        const seen: string[] = [];
        (window as any).__rewardFlares = seen;
        const observer = new MutationObserver(() => {
          root
            .querySelectorAll('[data-testid="xp-flare"]')
            .forEach((el) => seen.push(el.textContent || ''));
          root
            .querySelectorAll('[data-testid="resource-flare"] [data-item-id]')
            .forEach((el) => seen.push(el.getAttribute('data-item-id') || ''));
        });
        observer.observe(root, { childList: true, subtree: true });
        (window as any).__rewardObserver = observer;
      });
      if (tool === 'hand')
        await page.evaluate(() => {
          const w = window as any;
          w.__scoopFrames = [];
          w.__scoopObserver = w.scene.onAfterRenderObservable.add(() => {
            const state = w.__GAME_DEBUG__.getActionMotion();
            if (state?.action === 'Scoop')
              w.__scoopFrames.push({
                ...state,
                quantity:
                  w.__regolithReview.stores.get('inventory').getItemById('regolith')?.quantity ?? 0,
              });
          });
        });
      const before = await capture(page, tool);
      await page.screenshot({ path: info.outputPath(`${tool}-before.png`) });
      if (info.project.use.hasTouch)
        await page
          .getByRole('button', { name: tool === 'hand' ? /^Collect Regolith/ : /^Dig.*\+1/ })
          .tap();
      else await page.keyboard.press('KeyF');
      await expect.poll(() => count(page), { timeout: 15000 }).toBe(before.count + 1);
      await expect
        .poll(() => page.evaluate(() => (window as any).__rewardFlares))
        .toEqual(expect.arrayContaining(['+1 XP', 'regolith']));
      await page.evaluate(() => (window as any).__rewardObserver.disconnect());
      if (tool === 'hand') {
        const frames = await page.evaluate(() => {
          const w = window as any;
          w.scene.onAfterRenderObservable.remove(w.__scoopObserver);
          return w.__scoopFrames;
        });
        fs.writeFileSync(info.outputPath('scoop-contact.json'), JSON.stringify(frames, null, 2));
        expect(frames.some((f: any) => f.phase === 'reach')).toBe(true);
        expect(
          frames.some(
            (f: any) => f.phase === 'reach' && f.contactDue && f.quantity === before.count
          )
        ).toBe(true);
      }
      const after = await measure(page, tool);
      fs.writeFileSync(
        info.outputPath(`${tool}-physical.json`),
        JSON.stringify({ before, after }, null, 2)
      );
      expect(after.changed.length).toBeGreaterThan(0);
      if (boundary)
        expect(new Set(after.changed.map((v: any) => v.key)).size).toBeGreaterThanOrEqual(2);
      expect(Math.min(...after.changed.map((v: any) => v.after - v.before))).toBeLessThan(-0.05);
      expect(after.rayHeight).toBeLessThan(before.rayHeight - 0.02);
      await page.screenshot({ path: info.outputPath(`${tool}-after.png`) });
    }
    const inputCount = {
      device: info.project.use.hasTouch ? 'touch' : 'desktop',
      trustedClicks: await clickCounter.count(),
      digCommands: 2,
      blockedCommands: 1,
      keyboardCommands: info.project.use.hasTouch ? 0 : 3,
      setup:
        'RAW/shovel/pickaxe/jetpack fixtures and view pitch; capacity failure is a fixture; no saved grants or earned-progression claim',
    };
    await clickCounter.stop();
    fs.writeFileSync(
      info.outputPath('collection-actions.json'),
      JSON.stringify(inputCount, null, 2)
    );
    const saved = await page.evaluate(async () => {
      const r = (window as any).__regolithReview,
        p = r.stores.get('production').data;
      const byChunk = new Map<string, any[]>();
      for (const phase of r.phases)
        for (const c of phase.changed) {
          const a = byChunk.get(c.key) ?? [];
          a.push(c);
          byChunk.set(c.key, a);
        }
      // Read the actual native-height IndexedDB transaction, not just the Pinia cache.
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const q = indexedDB.open('game-terrain');
        q.onsuccess = () => resolve(q.result);
        q.onerror = () => reject(q.error);
      });
      const native = [] as any[];
      for (const [key, changes] of byChunk) {
        const persistenceKey = window.terrainManager!.loadedChunks.get(key)!.getPersistenceKey();
        const record = await new Promise<any>((resolve, reject) => {
          const q = db
            .transaction('terrain-chunks')
            .objectStore('terrain-chunks')
            .get(persistenceKey);
          q.onsuccess = () => resolve(q.result);
          q.onerror = () => reject(q.error);
        });
        const mesh = window.terrainManager!.loadedChunks.get(key)!.getMesh()!,
          positions = mesh.getVerticesData('position')!;
        for (const c of changes) {
          const x = c.vertex % c.resolution,
            z = Math.floor(c.vertex / c.resolution),
            v = record?.vertexData.find((v: any) => v.x === x && v.y === z);
          if (!v) throw Error('Native edit not persisted');
          native.push({
            key,
            persistenceKey,
            vertex: c.vertex,
            height: positions[c.vertex * 3 + 1],
            savedHeight: v.height,
          });
        }
      }
      db.close();
      return {
        native,
        items: JSON.parse(JSON.stringify(r.stores.get('inventory').items)),
        baseline: r.baseline,
        ledger: {
          excavation: p.excavation ?? null,
          ore: p.ore ?? null,
          spent: p.groundSpent,
          capacity: p.groundCapacity,
        },
        phases: r.phases,
      };
    });
    for (const v of saved.native) expect(v.savedHeight).toBeCloseTo(v.height, 5);
    expect(saved.ledger).toEqual(saved.baseline);
    expect(await count(page)).toBe(2);
    await page.reload();
    if (info.project.use.hasTouch) await page.getByRole('button', { name: /^play/i }).first().tap();
    else await page.getByRole('button', { name: /^play/i }).first().click();
    await ready(page);
    const restored = await page.evaluate((saved) => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s,
        p = stores.get('production').data;
      return {
        items: JSON.parse(JSON.stringify(stores.get('inventory').items)),
        ledger: {
          excavation: p.excavation ?? null,
          ore: p.ore ?? null,
          spent: p.groundSpent,
          capacity: p.groundCapacity,
        },
        native: saved.native.map((v: any) => ({
          ...v,
          actual: window
            .terrainManager!.loadedChunks.get(v.key)
            ?.getMesh()
            ?.getVerticesData('position')?.[v.vertex * 3 + 1],
        })),
      };
    }, saved);
    expect(restored.items).toEqual(saved.items);
    expect(restored.ledger).toEqual(saved.baseline);
    for (const v of restored.native) expect(v.actual).toBeCloseTo(v.height, 5);
    await page.screenshot({ path: info.outputPath('after-reload.png') });
    expect(errors).toEqual([]);
    fs.writeFileSync(
      info.outputPath('collection-reload.json'),
      JSON.stringify({ saved, restored, errors }, null, 2)
    );
  });
async function count(page: Page) {
  return page.evaluate(() => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    return stores.get('inventory').getItemById('regolith')?.quantity ?? 0;
  });
}
async function capture(page: Page, tool: string) {
  return page.evaluate((tool) => {
    const r = (window as any).__regolithReview,
      scene = window.scene,
      cam = (window as any).camera.babylonCamera,
      ray = cam.getForwardRay(100);
    const hit = scene.pickWithRay(ray, (m) => m.metadata?.isTerrainChunk === true);
    if (!hit?.pickedPoint) throw Error('Expected real native reticle target');
    const chunks = new Map();
    for (const [key, c] of window.terrainManager!.loadedChunks) {
      const m = c.getMesh();
      if (m)
        chunks.set(key, {
          positions: Float32Array.from(m.getVerticesData('position')!),
          resolution: c.getResolution(),
        });
    }
    r.current = { tool, chunks, point: hit.pickedPoint.clone() };
    return {
      count: r.stores.get('inventory').getItemById('regolith')?.quantity ?? 0,
      rayHeight: hit.pickedPoint.y,
      point: { x: hit.pickedPoint.x, y: hit.pickedPoint.y, z: hit.pickedPoint.z },
      mesh: hit.pickedMesh!.name,
    };
  }, tool);
}
async function measure(page: Page, tool: string) {
  return page.evaluate((tool) => {
    const r = (window as any).__regolithReview,
      old = r.current,
      changed = [] as any[];
    for (const [key, snapshot] of old.chunks) {
      const before = snapshot.positions;
      const mesh = window.terrainManager!.loadedChunks.get(key)?.getMesh(),
        p = mesh?.getVerticesData('position');
      if (!p) continue;
      for (let i = 1; i < Math.min(p.length, snapshot.resolution ** 2 * 3); i += 3)
        if (Math.abs(p[i] - before[i]) > 0.0001)
          changed.push({
            key,
            vertex: (i - 1) / 3,
            resolution: snapshot.resolution,
            before: before[i],
            after: p[i],
          });
    }
    const ray = (window as any).camera.babylonCamera.getForwardRay(20);
    ray.origin.set(old.point.x, old.point.y + 5, old.point.z);
    ray.direction.set(0, -1, 0);
    ray.length = 20;
    const hit = window.scene.pickWithRay(ray, (m) => m.metadata?.isTerrainChunk === true);
    if (!hit?.pickedPoint) throw Error('Sculpted collider disappeared');
    const borders = new Map<string, number[]>();
    for (const [key, chunk] of window.terrainManager!.loadedChunks) {
      const mesh = chunk.getMesh(),
        p = mesh?.getVerticesData('position'),
        n = chunk.getResolution();
      if (!mesh || !p) continue;
      for (let z = 0; z < n; z++)
        for (let x = 0; x < n; x++)
          if (x === 0 || z === 0 || x === n - 1 || z === n - 1) {
            const i = (z * n + x) * 3,
              k = `${(p[i] + mesh.position.x).toFixed(4)},${(p[i + 2] + mesh.position.z).toFixed(4)}`;
            const ys = borders.get(k) ?? [];
            ys.push(p[i + 1] + mesh.position.y);
            borders.set(k, ys);
          }
    }
    const seamError = Math.max(
      0,
      ...[...borders.values()]
        .filter((a) => a.length > 1)
        .map((a) => Math.max(...a) - Math.min(...a))
    );
    if (seamError > 0.0001) throw Error(`Native patch seam ${seamError}m`);
    const after = { tool, changed, rayHeight: hit.pickedPoint.y, seamError };
    r.phases.push(after);
    return after;
  }, tool);
}
