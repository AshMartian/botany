import { test, expect } from '@playwright/test';

test('paid handheld surveys, powered charging, and one owned scout survive a mission', async ({
  page,
}, info) => {
  test.setTimeout(160000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory'),
      production = stores.get('production');
    (window as any).surveyTest = { inv, production, stores };
    for (const [id, n] of Object.entries({ iron: 2, wire: 1, regolith: 2 }))
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId(id, n));
    (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', -6, 0);
    const result = await stores.get('building').craftRecipe('craft_scanner');
    if (!result.success) throw Error(result.message);
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('scanner').stackId);
  });
  const state = () =>
    page.evaluate(() => {
      const { inv, production } = (window as any).surveyTest;
      return {
        charge:
          production.data.surveyEquipment?.devices[inv.getItemById('scanner').stackId]?.charge ?? 8,
        history: production.data.surveyEquipment?.history ?? [],
        devices: production.data.surveyEquipment?.devices ?? {},
      };
    });
  await expect(page.getByRole('button', { name: 'Scan', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect.poll(async () => (await state()).charge).toBe(7);
  await expect.poll(async () => (await state()).history.length).toBe(1);
  await page.getByRole('button', { name: 'Directional', exact: true }).click();
  await page.waitForTimeout(250);
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyF');
  await expect.poll(async () => (await state()).charge).toBe(5);
  expect((await state()).history[1].footprint.kind).toBe('cone');
  await page.getByRole('button', { name: 'Recharge at station', exact: true }).click();
  await expect.poll(async () => (await state()).charge).toBeGreaterThan(5);
  await page.screenshot({ path: info.outputPath('scanner-field.png') });
  await page.keyboard.press('KeyI');
  const inventory = page.locator('.inventory-panel');
  await inventory.getByRole('button', { name: 'Workshop', exact: true }).click();
  await expect(page.locator('#terr-a-bevel')).toBeVisible();
  await page.getByRole('button', { name: 'Discoveries', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Terr-A · Saved discoveries' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Mark waypoint/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  const scout = await page.evaluate(async () => {
    const { inv, stores } = (window as any).surveyTest;
    stores.get('colony').data.xp = 10;
    for (const id of ['survey_controller', 'survey_scout'])
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId(id));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('survey_controller').stackId);
    (window as any).scene.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x =
      0.7;
    return inv.getItemById('survey_scout').stackId;
  });
  await expect(page.getByRole('button', { name: 'Launch scout', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Launch scout', exact: true }).click();
  await expect.poll(async () => (await state()).devices[scout]?.status).toBe('Launching');
  const reserved = (await state()).devices[scout].charge;
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).scene.meshes.some((m: any) => m.metadata?.surveyScoutId))
    )
    .toBeTruthy();
  await expect
    .poll(async () => (await state()).history.some((h: any) => h.source === 'scout'), {
      timeout: 45000,
    })
    .toBe(true);
  await expect
    .poll(async () => (await state()).devices[scout]?.status, { timeout: 45000 })
    .toBe('Ready');
  expect((await state()).devices[scout].charge).toBe(reserved);
  expect(
    await page.evaluate(
      (id) => (window as any).surveyTest.inv.items.filter((i: any) => i.stackId === id).length,
      scout
    )
  ).toBe(1);
  await page.screenshot({ path: info.outputPath('scout-returned.png') });
  expect(errors).toEqual([]);
});
