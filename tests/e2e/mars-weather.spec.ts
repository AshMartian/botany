import { expect, test } from '@playwright/test';
import {
  startAtConstructionSite,
  fundDesign,
  chooseStructure,
  surfaceClick,
} from './helpers/construction';
import { captureUi, countUiClicks } from './helpers/uiAudit';

test('surface sun crosses the horizon in step with the globe', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    console.log(e.message);
    errors.push(e.message);
  });
  page.on('console', (m) => {
    if (
      m.type() === 'error' &&
      /shader|GL_INVALID|WebGL|ReferenceError|TypeError/i.test(m.text())
    ) {
      console.log(m.text().slice(0, 420));
      errors.push(m.text().slice(0, 120));
    }
  });
  await startAtConstructionSite(page);
  await page.goto('/?quality=balanced');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Advance the saved colony clock for these visual probes only.
  const setClock = async (seconds: number, yaw: number) => {
    await page.evaluate(
      async ({ seconds, yaw }) => {
        const store = '/src/stores/colonyStore.ts';
        const c = (await import(store)).useColonyStore();
        if (!(await c.edit((d:any) => { d.clock = seconds; }))) throw Error('Clock fixture failed');
        const h = (window as any).camera.meshHead;
        h.rotation.y = yaw;
        window.scene.getMeshById(h.id.replace('playerHead_', 'playerFoot_'))!.rotation.y = yaw;
        h.rotation.x = -0.07;
      },
      { seconds, yaw }
    );
    await page.waitForTimeout(1200);
    const reading = await page.evaluate(async () => {
      const path = '/src/models/MarsClimate.ts';
      const { climateAt, sunAtGlobe } = await import(path);
      const s = window.scene;
      const sun = s.metadata.toSun;
      const r = climateAt();
      return {
        local: r.localHour,
        light: s.getLightById('MainDirectionLight')?.intensity,
        sun: sun.asArray(),
        dust: s.metadata.climate.dust,
        projection: sunAtGlobe(),
        kW: r.solarFactor * 12,
        expected: [r.east, r.up, -r.north],
      };
    });
    console.log(seconds, reading);
    for (let i = 0; i < 3; i++)
      expect(Math.abs(reading.sun[i] - reading.expected[i])).toBeLessThan(0.04);
    return reading;
  };
  const shot = (name: string) => captureUi(page, info, name + '.jpg', 90);
  expect((await setClock(120, 1.2)).light).toBeGreaterThan(0);
  await shot('noon');
  await setClock(441, -1.2);
  await shot('sunset');
  await setClock(474, -1.2);
  await shot('twilight');
  expect(await setClock(840, -1.2)).toMatchObject({ light: 0, kW: 0 });
  await shot('midnight');
  await setClock(1232, 1.96);
  await shot('sunrise');
  await page.locator('#canvas').focus();
  await page.keyboard.press('m');
  await expect(page.locator('.orbital-map')).toHaveAttribute('data-view', 'planet');
  await page.waitForTimeout(13000);
  await shot('globe');
  expect(errors).toEqual([]);
});

test('build two gas inlets and carry an overnight pump through refuelling and reload', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    console.log(e.message);
    errors.push(e.message);
  });
  await startAtConstructionSite(page);
  const play = async () => {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(
      () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
      null,
      { timeout: 110000 }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
  };
  await page.goto('/?quality=low');
  await play();
  const ids = await page.evaluate(async () => {
    const path = '/src/stores/',
      model = '/src/models/machines/Production.ts';
    const b = (await import(path + 'buildingStore.ts')).useBuildingStore();
    const p = (await import(path + 'productionStore.ts')).useProductionStore();
    const c = (await import(path + 'colonyStore.ts')).useColonyStore();
    if (!(await c.edit((d:any) => { d.clock = 800; }))) throw Error('Clock fixture failed');
    const game = (window as any).__GAME_DEBUG__;
    const from = game.placeBuildingNearPlayer('storage_depot_01', -6, 6);
    const gen = game.placeBuildingNearPlayer('methane_generator_01', 6, 6);
    const bank = game.placeBuildingNearPlayer('powerpack_01', -6, -6);
    const pump = game.placeBuildingNearPlayer('water_extractor_01', 6, -6);
    await (await import('/scripts/qa/seed-sites.ts' as string)).seedSites(b, [from, gen, bank, pump]);
    await p.load();
    const { unitFor } = await import(model);
    if (
      !(await p.transact(({ production: s }: any) => {
        unitFor(s, from).stock = { iron: 18, methane: 4, oxygen: 8 };
        unitFor(s, bank).reserveKwh = 1;
        return 'Ready';
      }))
    )
      throw Error(p.message);
    return { from, gen, bank };
  });
  const state = () =>
    page.evaluate(async ({ gen, from, bank }) => {
      const path = '/src/stores/';
      const p = (await import(path + 'productionStore.ts')).useProductionStore();
      const m = (await import(path + 'machineStore.ts')).useMachineStore();
      const c = (await import(path + 'colonyStore.ts')).useColonyStore();
      const unit = p.data.units[gen];
      return {
        clock: c.data.clock,
        remaining: unit?.burnSeconds,
        iron: p.data.units[from]?.stock.iron,
        lines: p.data.lines?.length,
        generated: m.powerDispatch.generatedKw,
        consumed: m.powerDispatch.consumedKw,
        stored: p.data.units[bank]?.reserveKwh,
        kw: m.powerDispatch.batteryKw.get(bank),
      };
    }, ids);
  const shot = (name: string) => captureUi(page, info, name + '.jpg', 88);
  const clicks = await countUiClicks(page);
  await page.locator('#canvas').focus();
  await page.keyboard.press('n');
  const ui = page.getByTestId('world-build-view');
  await expect(ui).toHaveAttribute('data-camera', 'drone');
  const pin = (id: string) => ui.locator('[data-pin="' + id + '"]');
  await ui.getByRole('button', { name: 'Manage', exact: true }).click();
  await expect(ui.getByTestId('grid-outlook')).toContainText('Until sunrise');
  await shot('overview');
  await expect.poll(state).toMatchObject({ generated: 0, consumed: 8, kw: 8 });
  for (const gas of ['Methane', 'Oxygen']) {
    if (!(await ui.getByRole('button', { name: 'Pipe in ' + gas }).isVisible()))
      await pin(ids.gen).click();
    await expect(ui.getByRole('region', { name: 'Generator fuel' })).toBeVisible();
    await shot('need-' + gas);
    if (gas === 'Methane') {
      await page.setViewportSize({ width: 390, height: 844 });
      await shot('fuel-phone');
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    await ui.getByRole('button', { name: 'Pipe in ' + gas }).click();
    await shot('routing-' + gas);
    await pin(ids.from).click();
    const connect = ui.getByTestId('world-connect');
    await expect(connect).toBeEnabled();
    await connect.click();
    await expect.poll(async () => (await state()).lines).toBe(gas === 'Methane' ? 1 : 2);
    await ui.getByRole('button', { name: 'Manage', exact: true }).click();
  }
  await expect
    .poll(state, { timeout: 45000 })
    .toMatchObject({ generated: 12, consumed: 8, kw: -4 });
  const running = await state();
  console.log(running);
  expect(running.iron).toBeLessThan(18);
  await expect.poll(async () => (await state()).stored).toBeGreaterThan(running.stored);
  await shot('running');
  await page.setViewportSize({ width: 844, height: 390 });
  await shot('landscape');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot('portrait');
  await page.setViewportSize({ width: 1280, height: 720 });
  // Crowded sites mute pins. Select the Powerpack's physical model.
  await page.mouse.click(475, 486);
  await expect(ui.getByTestId('grid-battery')).toBeVisible();
  await shot('battery');
  console.log('Trusted clicks through charging', await clicks.count());
  await clicks.stop();
  await fundDesign(page, 'wind_turbine_01');
  await chooseStructure(page, 'wind_turbine_01');
  await surfaceClick(page, 360, 348);
  await expect(page.getByTestId('world-footprint')).toContainText('m/s');
  await shot('wind-site');
  await page.reload();
  await play();
  await expect
    .poll(state)
    .toMatchObject({ generated: 12, consumed: 8, kw: -4, lines: 2, iron: running.iron });
  expect((await state()).clock).toBeGreaterThanOrEqual(running.clock);
  expect(errors).toEqual([]);
});
