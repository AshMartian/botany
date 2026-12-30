import { test, expect } from '@playwright/test';

test('connected tanks share water automatically and retain it on reload', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      cp = '/src/stores/colonyStore.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      c = (await import(cp)).useColonyStore();
    const game = (window as any).__GAME_DEBUG__;
    const a = game.placeBuildingNearPlayer('water_tank_01', -7, 9),
      bId = game.placeBuildingNearPlayer('water_tank_01', 7, 9);
    await b.saveIrrigation([a, bId]);
    await p.load();
    if (!c.savePatch({ stored: { ...c.data.stored, [a]: 12, [bId]: 0 } })) throw Error(c.message);
    return { a, b: bId };
  });
  const balanced = async ({ a, b }: { a: string; b: string }) => {
    const cp = '/src/stores/colonyStore.ts';
    const c = (await import(cp)).useColonyStore();
    return (
      Math.abs((c.data.stored[a] ?? 0) - 6) < 0.01 && Math.abs((c.data.stored[b] ?? 0) - 6) < 0.01
    );
  };
  await page.waitForFunction(balanced, ids, { timeout: 30000 });
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await page.waitForFunction(balanced, ids, { timeout: 30000 });
});

test('tank water reaches an empty refinery through a junction and survives reload', async ({
  page,
}) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Seed the connected structures and 4 L; normal production ticks make the transfer.
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      cp = '/src/stores/colonyStore.ts',
      mp = '/src/models/machines/Production.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      c = (await import(cp)).useColonyStore(),
      model = await import(mp),
      game = (window as any).__GAME_DEBUG__;
    const tank = game.placeBuildingNearPlayer('water_tank_01', -7, 9),
      junction = game.placeBuildingNearPlayer('pipe_joint_01', 0, 9),
      refinery = game.placeBuildingNearPlayer('refinery_01', 7, 9);
    await b.saveIrrigation([tank, junction, refinery]);
    await p.load();
    if (!c.savePatch({ stored: { ...c.data.stored, [tank]: 4 } })) throw Error(c.message);
    const ok = await p.transact(({ production }: any) => {
      const base = {
        kind: 'pipe',
        bends: [],
        item: 'water',
        reserve: 0,
        fast: false,
        sections: 1,
        progress: 0,
        paused: false,
      };
      production.lines = [
        ...(production.lines || []),
        { ...base, id: 'test-trunk', from: junction, to: tank },
        { ...base, id: 'test-feed', from: junction, to: refinery },
      ];
      const unit = model.unitFor(production, refinery);
      unit.stock = {};
      unit.refinery = { goal: 'iron', auto: true, allowRegolith: true };
      return 'Water flow fixture';
    });
    if (!ok) throw Error(p.message);
    return { tank, junction, refinery };
  });
  await page.waitForFunction(
    async ({ tank, refinery }) => {
      const pp = '/src/stores/productionStore.ts',
        cp = '/src/stores/colonyStore.ts';
      const p = (await import(pp)).useProductionStore(),
        c = (await import(cp)).useColonyStore();
      return p.data.units[refinery]?.stock.water === 1 && c.data.stored[tank] === 3;
    },
    ids,
    { timeout: 60000 }
  );
  await page.evaluate(
    ({ refinery }) => (window as any).__GAME_DEBUG__.openMachineMenu(refinery, 'refinery_01'),
    ids
  );
  await page.getByRole('tab', { name: 'Connections' }).click();
  await expect(page.getByTestId('refinery-water-supply')).toContainText('1 L buffered');
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await page.waitForFunction(
    async ({ tank, refinery }) => {
      const pp = '/src/stores/productionStore.ts',
        cp = '/src/stores/colonyStore.ts';
      const p = (await import(pp)).useProductionStore(),
        c = (await import(cp)).useColonyStore();
      return p.ready && p.data.units[refinery]?.stock.water === 1 && c.data.stored[tank] === 3;
    },
    ids,
    { timeout: 60000 }
  );
});
