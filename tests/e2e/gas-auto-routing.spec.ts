import { test, expect } from '@playwright/test';
import { chooseOption } from './helpers/selection';

test('gas routes backwards automatically and the player can save a direction lock', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned, null, { timeout: 120000 });
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts', pp = '/src/stores/productionStore.ts', mp = '/src/models/machines/Production.ts';
    const b = (await import(bp)).useBuildingStore(), p = (await import(pp)).useProductionStore(), model = await import(mp);
    const game = (window as any).__GAME_DEBUG__;
    const a = game.placeBuildingNearPlayer('storage_depot_01', -8, 9), j = game.placeBuildingNearPlayer('pipe_joint_01', 0, 9), receiver = game.placeBuildingNearPlayer('storage_depot_01', 8, 9), solar = game.placeBuildingNearPlayer('solar_array_01', 8, -6);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [a, j, receiver, solar]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      const line = { kind: 'pipe', item: 'oxygen', bends: [], reserve: 0, paused: false, fast: false, sections: 1, progress: 0 };
      production.lines = [...(production.lines ?? []), { ...line, id: 'gas-a', from: a, to: j }, { ...line, id: 'gas-b', from: j, to: receiver }];
      model.unitFor(production, receiver).stock.oxygen = 2;
      return '';
    });
    if (!ok) throw Error(p.message);
    return { a, receiver };
  });
  await page.waitForFunction(async ({ a, receiver }) => {
    const pp = '/src/stores/productionStore.ts', p = (await import(pp)).useProductionStore();
    return p.data.units[a]?.stock.oxygen === 2 && p.data.units[receiver]?.stock.oxygen === 0;
  }, ids, { timeout: 60000 });
  await page.evaluate(async () => {
    const sp = '/src/stores/sitePlanStore.ts';
    const plan = (await import(sp)).useSitePlanStore(), line = plan.lines.find((x: any) => x.id === 'gas-a');
    plan.open('', null, { draft: line, editId: line.id });
  });
  const planner = page.getByRole('dialog', { name: 'Colony Build & Craft Hub' });
  await expect(planner.getByTestId('gas-direction-control')).toBeVisible();
  await chooseOption(planner.getByLabel('Gas direction'), 'forward');
  await expect.poll(() => page.evaluate(async () => {
    const sp = '/src/stores/sitePlanStore.ts';
    return (await import(sp)).useSitePlanStore().lines.find((x: any) => x.id === 'gas-a')?.gasDirection;
  })).toBe('forward');
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned, null, { timeout: 120000 });
  await expect.poll(() => page.evaluate(async () => {
    const pp = '/src/stores/productionStore.ts', p = (await import(pp)).useProductionStore();
    return p.data.lines?.find((x: any) => x.id === 'gas-a')?.gasDirection;
  }), { timeout: 30000 }).toBe('forward');
});
