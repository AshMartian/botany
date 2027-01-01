import { test, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import { ready, snapshot, failureState } from './helpers/excavatorReview';
import { assertTerrainAlbedo } from './helpers/terrainAlbedo';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { beginTerrainLatency, finishTerrainLatency } from './helpers/terrainLatency';

test.afterEach(async ({ page }, info) => failureState(page, info));
async function press(page: Page, info: TestInfo, name: RegExp | string) {
  const target = page
    .getByRole('group', { name: 'Target actions', exact: true })
    .getByRole('button', { name, exact: typeof name === 'string' })
    .first();
  const button = (await target.count())
    ? target
    : page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  await expect(button).toBeEnabled();
  if (info.project.use.hasTouch) await button.tap();
  else await button.click();
}
let aimSequence = 0;
async function aimCavity(page: Page, mode: string, info: TestInfo) {
  const sequence = ++aimSequence;
  let capturedBlock = false;
  const yaw = await page.evaluate(() => (window as any).camera.meshHead.rotation.y);
  const probes: unknown[] = [];
  for (const offset of [0, 0.3, -0.3, 0.6, -0.6]) {
    for (const pitch of [1.05, 0.9, 1.2, 0.75, 1.35, 0.6]) {
      await page.evaluate(
        ({ yaw, pitch }) => {
          const head = (window as any).camera.meshHead;
          head.rotation.set(pitch, yaw, 0);
          // Body.follow owns head yaw. This declared view/facing assistance
          // keeps the intended review direction; no position or ledger changes.
          window.scene.getMeshByName(head.name.replace('playerHead_', 'playerFoot_'))!.rotation.y =
            yaw;
        },
        { yaw: yaw + offset, pitch }
      );
      await page.waitForTimeout(500);
      const read = () =>
        page.evaluate((mode) => {
          const w = window as any,
            scene = w.scene;
          const hit = scene.pickWithRay(
            w.camera.babylonCamera.getForwardRay(12),
            (m: any) => m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain
          );
          const actions = (
            document.querySelector('#app') as any
          ).__vue_app__.config.globalProperties.$pinia._s.get('player').interactions;
          return {
            volume: !!hit?.pickedMesh?.metadata?.volumetricTerrain,
            point: hit?.pickedPoint?.asArray(),
            normal: hit?.getNormal(true, true)?.asArray(),
            actions: actions.map((a: any) => ({
              text: a.text,
              disabled: a.disabled,
              detail: a.detail,
            })),
            offered: actions.some((a: any) => a.displayText === mode && !a.disabled),
            preparing: actions.some((a: any) => /Preparing ground/.test(a.text)),
          };
        }, mode);
      let probe = await read();
      const deadline = Date.now() + 5000;
      while (probe.preparing && Date.now() < deadline) {
        await page.waitForTimeout(100);
        probe = await read();
      }
      probes.push({ offset, pitch, ...probe });
      if (!probe.offered && !capturedBlock) {
        capturedBlock = true;
        await captureUi(page, info, `${mode.toLowerCase()}-${sequence}-blocked-target.png`);
      }
      if (probe.volume && probe.offered) return { ...probe, probes };
    }
  }
  return { failed: true, probes };
}
async function forward(page: Page, touch: boolean) {
  if (!touch) {
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(300);
    await page.keyboard.up('KeyW');
    return;
  }
  const box = await page.locator('#controller_move').boundingBox();
  if (!box) throw Error('Expected the actual touch movement surface');
  const cdp = await page.context().newCDPSession(page),
    x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y, id: 1 }],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x, y: y - box.height * 0.3, id: 1 }],
  });
  await page.waitForTimeout(300);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
async function soil(page: Page) {
  return page.evaluate(() => {
    const s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    return {
      regolith: s
        .get('inventory')
        .items.filter((i: any) => i.id === 'regolith')
        .reduce((n: number, i: any) => n + i.quantity, 0),
      excavation: JSON.parse(JSON.stringify(s.get('production').data.excavation)),
      ore: JSON.parse(JSON.stringify(s.get('production').data.ore ?? null)),
    };
  });
}

// Owned tools, two bag units, 3.44 m³ recovered soil and flat RAW are declared engineering setup.
// Restore the bore before re-digging, so newly dug fractional soil does not
// invalidate the paid-fill premise. All actions/ledgers use the compiled runtime.
test('shovel digs and blends a real auger cavity across native sectors with conserved fill and reload', async ({
  page,
}, info) => {
  const touch = !!info.project.use.hasTouch,
    errors: string[] = [],
    log: unknown[] = [];
  const record = (row: unknown) => {
    log.push(row);
    fs.writeFileSync(info.outputPath('stroke-ledger.json'), JSON.stringify(log, null, 2));
  };
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem('playerGlobalPosition'))
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({
          position: { x: 3840.5 / 18432, z: 3838.4 / 9216 },
          timestamp: Date.now(),
        })
      );
  });
  await page.goto('/?quality=' + (touch ? 'low' : 'balanced'));
  await press(page, info, /^play/i);
  await ready(page);
  await page.evaluate(async () => {
    const s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s,
      inv = s.get('inventory');
    for (const [id, index] of [
      ['auger', 0],
      ['shovel', 1],
    ] as const) {
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId(id));
      await inv.moveItem(inv.currentPlayerId, inv.getItemById(id).stackId, {
        type: 'hotbar',
        index,
      });
    }
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 2));
    // Prior recovered soil is declared before any input. 3.44m³ leaves a smaller
    // fraction than the first meaningful fill after collection. The first real bore
    // crosses the four-m³ collection threshold; restoring its cavity then
    // genuinely requires bag material, without repeatedly filling a closed top.
    await s.get('production').transact(({ production }: any) => {
      production.excavation = {
        version: 1,
        patches: {},
        removedVolume: 3.44,
        manualRemainder: 3.44,
        autoOrdinal: {},
      };
      return 'Prepared owned recovered soil';
    });
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('auger').stackId);
    (window as any).camera.meshHead.rotation.x = 0.7;
  });
  await ready(page);
  const inputCounter = await countUiClicks(page, touch ? 'pointerup' : false);
  await expect(page.getByRole('button', { name: /^Bore\b/ }).first()).toBeEnabled();
  await captureUi(page, info, 'auger-envelope.png');
  const beforeBore = await soil(page);
  await press(page, info, /^Bore\b/);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const p = (
          document.querySelector('#app') as any
        ).__vue_app__.config.globalProperties.$pinia._s.get('production');
        return p.data.excavation?.removedVolume ?? 0;
      })
    )
    .toBeGreaterThan(beforeBore.excavation.removedVolume);
  await ready(page);
  const afterBore = await soil(page);
  expect(afterBore.regolith).toBeGreaterThan(beforeBore.regolith);
  expect(
    4 * (afterBore.regolith - beforeBore.regolith) +
      afterBore.excavation.manualRemainder -
      beforeBore.excavation.manualRemainder
  ).toBeCloseTo(afterBore.excavation.removedVolume - beforeBore.excavation.removedVolume, 5);
  record({ phase: 'bore', before: beforeBore, after: afterBore });
  const shovel = page.locator('.hotbar-container:not(.inventory-mode) [data-inventory-index="1"]');
  if (touch) await shovel.tap();
  else await shovel.click();
  const options = page.getByRole('group', { name: 'Shovel mode' });
  if (!(await options.isVisible())) await page.locator('.tool-overlay .tool-title').tap();
  if (touch) await expect(page.locator('.tool-overlay')).not.toContainText('Hold F');
  if (touch && (page.viewportSize()?.width ?? 999) < 620) {
    const bounds = await options.getByRole('button').evaluateAll((nodes) =>
      nodes.map((node) => {
        const b = node.getBoundingClientRect();
        return {
          x: b.x,
          y: b.y,
          width: b.width,
          height: b.height,
          fits: node.scrollWidth <= node.clientWidth,
        };
      })
    );
    expect(bounds).toHaveLength(4);
    expect(Math.abs(bounds[0].y - bounds[1].y)).toBeLessThan(1);
    expect(Math.abs(bounds[2].y - bounds[3].y)).toBeLessThan(1);
    expect(bounds[2].y).toBeGreaterThan(bounds[0].y);
    expect(bounds.every((b) => b.width >= 44 && b.height >= 44 && b.fits)).toBe(true);
    fs.writeFileSync(info.outputPath('phone-shovel-grid.json'), JSON.stringify(bounds, null, 2));
  }
  const raise = options.getByRole('button', { name: 'Raise', exact: true });
  if (touch) await raise.tap();
  else await raise.click();
  const fillAim = await aimCavity(page, 'Raise', info);
  fs.writeFileSync(info.outputPath('shovel-fill-aim.json'), JSON.stringify(fillAim, null, 2));
  expect('failed' in fillAim).toBe(false);
  const beforeFill = await soil(page);
  // Re-selecting the same immediate mode is free and issues no terrain command.
  if (touch) await raise.tap();
  else await raise.click();
  expect(await soil(page)).toEqual(beforeFill);
  await captureUi(page, info, 'shovel-fill-quote.png');
  const quotedFill = await page.evaluate(() => {
    const s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    return s.get('player').interactions.find((a: any) => a.key === 'F')?.resourceDelta ?? 0;
  });
  if (quotedFill < 0) await captureUi(page, info, 'shovel-paid-fill-quote.png');
  await beginTerrainLatency(page, 'Raise', 'filledVolume');
  await press(page, info, /^Raise\b/);
  await expect
    .poll(async () => (await soil(page)).excavation.filledVolume ?? 0)
    .toBeGreaterThan(beforeFill.excavation.filledVolume ?? 0);
  await ready(page);
  await finishTerrainLatency(page, info, 'shovel-fill');
  const afterFill = await soil(page),
    added = afterFill.excavation.filledVolume - (beforeFill.excavation.filledVolume ?? 0);
  expect(
    (beforeFill.regolith - afterFill.regolith) * 4 +
      beforeFill.excavation.manualRemainder -
      afterFill.excavation.manualRemainder
  ).toBeCloseTo(added, 5);
  expect(beforeFill.regolith - afterFill.regolith).toBe(Math.max(0, -quotedFill));
  expect(afterFill.ore).toEqual(beforeFill.ore);
  for (const [key, patch] of Object.entries(beforeFill.excavation.patches) as any)
    expect(afterFill.excavation.patches[key].cuts).toEqual(patch.cuts);
  record({ phase: 'fill', before: beforeFill, after: afterFill, added });
  await assertTerrainAlbedo(page, info, 'shovel-backfill');
  const digMode = options.getByRole('button', { name: 'Dig', exact: true });
  if (touch) await digMode.tap();
  else await digMode.click();
  let aim = await aimCavity(page, 'Dig', info);
  for (let i = 0; 'failed' in aim && i < 3; i++) {
    await forward(page, touch);
    await ready(page);
    aim = await aimCavity(page, 'Dig', info);
  }
  fs.writeFileSync(info.outputPath('shovel-cavity-aim.json'), JSON.stringify(aim, null, 2));
  expect('failed' in aim).toBe(false);
  const beforeDig = await soil(page);
  await captureUi(page, info, 'shovel-cavity-before.png');
  await beginTerrainLatency(page, 'Dig');
  await press(page, info, /^Dig\b/);
  await expect
    .poll(async () => (await soil(page)).excavation.removedVolume)
    .toBeGreaterThan(beforeDig.excavation.removedVolume);
  await ready(page);
  await finishTerrainLatency(page, info, 'shovel-dig');
  record({ phase: 'dig', before: beforeDig, after: await soil(page) });
  // Smooth the uneven floor before Flatten removes the same small features.
  // The separate saturated test covers legitimate sub-display no-ops.
  for (const mode of ['Smooth', 'Flatten']) {
    const option = options.getByRole('button', { name: mode, exact: true });
    if (touch) await option.tap();
    else await option.click();
    const blendAim = await aimCavity(page, mode, info);
    fs.writeFileSync(
      info.outputPath(mode.toLowerCase() + '-aim.json'),
      JSON.stringify(blendAim, null, 2)
    );
    expect('failed' in blendAim).toBe(false);
    const before = await soil(page);
    const quoted = await page.evaluate(() => {
      const s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
        ._s;
      return s.get('player').interactions.find((a: any) => a.key === 'F')?.resourceDelta ?? 0;
    });
    if (quoted < 0) await captureUi(page, info, 'shovel-paid-fill-quote.png');
    await press(page, info, new RegExp('^' + mode + '\\b'));
    await expect
      .poll(async () => JSON.stringify((await soil(page)).excavation))
      .not.toBe(JSON.stringify(before.excavation));
    await ready(page);
    const after = await soil(page);
    const worldSoil =
      (after.excavation.filledVolume ?? 0) -
      (before.excavation.filledVolume ?? 0) -
      (after.excavation.removedVolume - before.excavation.removedVolume);
    expect(
      (before.regolith - after.regolith) * 4 +
        before.excavation.manualRemainder -
        after.excavation.manualRemainder
    ).toBeCloseTo(worldSoil, 5);
    if (quoted < 0) expect(before.regolith - after.regolith).toBe(-quoted);
    else expect(after.regolith).toBeGreaterThanOrEqual(before.regolith);
    expect(after.ore).toEqual(before.ore);
    record({ phase: mode, before, after, worldSoil });
  }
  // Rough cuts vary slightly. At most two additional meaningful floor layers
  // can use the recovered fraction before payment; never force saturated edits.
  if (!log.some((row: any) => row.before.regolith > row.after.regolith)) {
    if (touch) await raise.tap();
    else await raise.click();
    for (
      let i = 0;
      i < 2 && !log.some((row: any) => row.before.regolith > row.after.regolith);
      i++
    ) {
      const paidAim = await aimCavity(page, 'Raise', info);
      expect('failed' in paidAim).toBe(false);
      const before = await soil(page);
      const quoted = await page.evaluate(() => {
        const s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
          ._s;
        return s.get('player').interactions.find((a: any) => a.key === 'F')?.resourceDelta ?? 0;
      });
      if (quoted < 0) await captureUi(page, info, 'shovel-paid-fill-quote.png');
      await press(page, info, /^Raise\b/);
      await expect
        .poll(async () => (await soil(page)).excavation.filledVolume ?? 0)
        .toBeGreaterThan(before.excavation.filledVolume ?? 0);
      await ready(page);
      const after = await soil(page),
        added = after.excavation.filledVolume - (before.excavation.filledVolume ?? 0);
      expect(added).toBeGreaterThanOrEqual(0.005);
      expect(before.regolith - after.regolith).toBe(Math.max(0, -quoted));
      expect(
        (before.regolith - after.regolith) * 4 +
          before.excavation.manualRemainder -
          after.excavation.manualRemainder
      ).toBeCloseTo(added, 5);
      expect(after.ore).toEqual(before.ore);
      record({ phase: 'meaningful-paid-fill', before, after, added, quoted });
    }
  }
  // At least one meaningful, quoted stroke must consume an actual bag unit.
  // Saturated-cavity refusal is covered separately; it cannot fund this claim.
  expect(log.some((row: any) => row.before.regolith > row.after.regolith)).toBe(true);
  await assertTerrainAlbedo(page, info, 'shovel-blended');
  const final = await soil(page),
    finalSnapshot = await snapshot(page);
  // Retain the ordinary during-work notices in earlier captures; dismiss them
  // through their real control for an unobstructed final geometry inspection.
  let noticeDismissals = 0;
  for (let i = 0; i < 3; i++) {
    const dismiss = page.getByRole('button', { name: /^Dismiss / }).first();
    if (!(await dismiss.isVisible())) break;
    if (touch) await dismiss.tap();
    else await dismiss.click();
    noticeDismissals++;
  }
  await captureUi(page, info, 'shovel-blended-world.png');
  const inputs = {
    noticeDismissals,
    trustedPointerActions: await inputCounter.count(),
    sameModeProbe: 1,
    viewSearch: 'declared view/facing assistance without position changes; not manual aiming',
    movement: 'normal W or touch joystick, up to three300ms advances',
  };
  await inputCounter.stop();
  await page.reload();
  await press(page, info, /^play/i);
  await ready(page);
  const restored = await soil(page);
  expect(restored).toEqual(final);
  const reloadSnapshot = await snapshot(page);
  expect(reloadSnapshot.groundSpent).toEqual(finalSnapshot.groundSpent);
  await assertTerrainAlbedo(page, info, 'shovel-blend-reloaded');
  await captureUi(page, info, 'shovel-blend-reloaded.png');
  fs.writeFileSync(
    info.outputPath('volume-shovel-actions.json'),
    JSON.stringify(
      {
        scope:
          'compiled engineering fixture, desktop/touch emulation; not a funded strategy or physical-device benchmark',
        inputs,
        log,
        final,
        restored,
        errors,
      },
      null,
      2
    )
  );
  fs.writeFileSync(
    info.outputPath('save.json'),
    JSON.stringify(await page.context().storageState({ indexedDB: true }))
  );
  expect(errors).toEqual([]);
});
