import { writeFile } from 'node:fs/promises';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { test, expect, type Locator } from '@playwright/test';

// Preserve the landscape touch fixture outside dedicated review projects.
test.use({
  viewport: async ({}, use, info) => {
    await use(
      info.project.metadata.uiAudit ? info.project.use.viewport! : { width: 906, height: 566 }
    );
  },
  hasTouch: async ({}, use, info) => {
    await use(info.project.use.hasTouch ?? true);
  },
});
test('Terr-C drains reachable veins of one selected resource without another order', async ({
  page,
  hasTouch,
}, info) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  const activate = (control: Locator) => (hasTouch ? control.tap() : control.click());
  await activate(page.locator('.play .button').first());
  await page.waitForFunction(() => {
    const s = (window as any).__GAME_DEBUG__?.getState();
    return s?.isPlayerSpawned && !s.isWorldLoading;
  });
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Seed two almost depleted surveyed seams, one exhausted and exactly 6 m³
  // of exposed iron. The rig still needs live power and the real work timer.
  const fixture = await page.evaluate(async () => {
    const base = '/src/stores/',
      terrain = '/src/models/terrain/';
    const debug = (window as any).__GAME_DEBUG__,
      b = (await import(base + 'buildingStore.ts')).useBuildingStore(),
      p = (await import(base + 'productionStore.ts')).useProductionStore(),
      m = (await import(base + 'machineStore.ts')).useMachineStore(),
      player = (await import(base + 'playerStore.ts')).usePlayerStore(),
      core = await import(terrain + 'UndergroundOre.ts'),
      coord = await import(terrain + 'OreCoordinates.ts');
    const foot = (window as any).scene.getMeshByName('playerFoot_' + player.selfPlayerId).position;
    const point = coord.engineToOre(foot);
    const local = { x: point.x, y: point.y, z: point.z };
    const seams = core
      .candidatesNear(local, 60, () => local.y, coord.activeOreFrame())
      .filter((d: any) => d.itemId === 'iron_ore')
      .map((d: any) => ({ d, point: coord.oreToEngine(d) }));
    const pairs = [];
    for (const a of seams)
      for (const b of seams) {
        const length = Math.hypot(a.point.x - b.point.x, a.point.z - b.point.z);
        if (length < 20 || length > 40) continue;
        const x = a.point.x * 0.55 + b.point.x * 0.45 - foot.x,
          z = a.point.z * 0.55 + b.point.z * 0.45 - foot.z;
        pairs.push({ a, b, x, z, distance: Math.hypot(x, z) });
      }
    const {
      a,
      b: second,
      x,
      z,
    } = pairs.filter((pair) => pair.distance > 4).sort((a, b) => a.distance - b.distance)[0];
    const spent = seams.find((row: any) => row !== a && row !== second);
    const id = debug.placeBuildingNearPlayer('excavator_01', x, z);
    await m.toggleMachineEnabled(id);
    const wind = [-1, 1].map((sign) =>
      debug.placeBuildingNearPlayer('wind_turbine_01', x + sign * 10, z - 6)
    );
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id, ...wind]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      const ore = core.discoverOre(core.newOreState(), [a.d, second.d, spent.d]);
      for (const [row, left] of [
        [a, 1],
        [second, 2],
        [spent, 0],
      ] as const) {
        ore.deposits[row.d.id].spent = core.ORE_CAPACITY - left;
        ore.loose[row.d.id] = left * core.ORE_VOLUME_PER_UNIT;
      }
      production.ore = ore;
      production.units[id] = { stock: {}, batches: 0, progress: 1 };
      return '';
    });
    if (!ok) throw Error(p.message);
    m.openMachine(id, 'excavator_01');
    return { id, first: a.d.id, second: second.d.id };
  });
  const read = () =>
    page.evaluate(async ({ id, first, second }) => {
      const path = '/src/stores/productionStore.ts';
      const state = (await import(path)).useProductionStore().data;
      const unit = state.units[id];
      return {
        target: unit?.oreDepositId,
        progress: unit?.progress,
        stock: unit?.stock.iron_ore ?? 0,
        first: state.ore.deposits[first].spent,
        second: state.ore.deposits[second].spent,
        status: unit?.status,
      };
    }, fixture);
  const panel = page.getByTestId('excavator-work-panel');
  const target = panel.getByRole('combobox', { name: 'Collection target' });
  if (info.project.metadata.uiAudit) await captureUi(page, info, 'collection-entry.png');
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport();
  const clicks = await countUiClicks(page);
  const inputs: string[] = [];
  const step = async (name: string, control: Locator) => {
    await activate(control);
    inputs.push(name);
  };
  await step('Open collection target', target);
  const rows = page.getByRole('option', { name: /Iron Ore/ });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('3 left · 2 reachable veins');
  await expect(rows).toContainText('Restarts cycle');
  await captureUi(page, info, 'grouped-ore.png');
  await step('Choose Iron Ore', rows);
  await expect(panel.getByRole('button', { name: /save collection target/i })).toHaveCount(0);
  await expect(target).toBeFocused();
  await expect.poll(read).toMatchObject({ target: fixture.first, stock: 0, progress: 0 });
  await expect(target).toContainText('Iron Ore');
  await expect(target).toHaveAttribute('aria-expanded', 'false');
  if (info.project.metadata.uiAudit) await captureUi(page, info, 'collection-applied.png');
  const count = await clicks.count();
  expect(count).toBe(2);
  await step('Resume building', page.getByRole('button', { name: 'Resume building', exact: true }));
  await expect
    .poll(read, { timeout: 30000 })
    .toMatchObject({ target: fixture.second, stock: 1, first: 48, second: 46 });
  await expect(target).toContainText('2 left · 1 reachable vein');
  await captureUi(page, info, 'next-vein.png');
  await expect.poll(read, { timeout: 45000 }).toMatchObject({ stock: 3, first: 48, second: 48 });
  await expect(panel.getByTestId('excavator-target-hint')).toContainText('Switch resources');
  const toProduce = await clicks.count();
  expect(toProduce).toBe(3);
  if (info.project.metadata.uiAudit) {
    await captureUi(page, info, 'collection-exhausted.png');
    const output = await read();

    await step('Open collection target', target);
    await step('Choose Local regolith', page.getByRole('option', { name: /Local regolith/ }));
    await expect(target).toHaveAttribute('data-value', '');
    await expect.poll(async () => (await read()).target).toBeUndefined();
    expect((await read()).stock).toBe(3);
    await captureUi(page, info, 'collection-return.png');
    const toCorrect = (await clicks.count()) - toProduce;
    expect(toCorrect).toBe(2);
    if (hasTouch) {
      const restart = panel.getByRole('button', { name: 'Restart quarry' });
      await expect(restart).toBeInViewport({ ratio: 1 });
      expect(
        await restart.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 1));
        })
      ).toBe(true);
    }
    await step('Inspect output', page.getByRole('tab', { name: 'Inventory', exact: true }));
    const ore = page.getByTestId('stock-here-iron_ore');
    await expect(ore).toBeVisible();
    await expect(ore).toHaveAccessibleName(/Iron Ore · 3\b/);
    await captureUi(page, info, 'inventory.png');
    const result = {
      start: 'Seeded paused Terr-C, Operate open, collection picker scrolled into view',
      device: hasTouch ? 'tap' : 'click',
      viewport: page.viewportSize(),
      inputs: inputs.slice(0, toProduce),
      inputsToApply: count,
      inputsToProduce: toProduce,
      output,
      returnToRegolith: inputs.slice(toProduce, toProduce + toCorrect),
      inspectOutput: (await clicks.count()) - toProduce - toCorrect,
      inputsToReturn: toCorrect,
      ironRetained: (await read()).stock,
    };
    await writeFile(info.outputPath('collection-actions.json'), JSON.stringify(result, null, 2));
  }
  await clicks.stop();
  expect(errors).toEqual([]);
});
