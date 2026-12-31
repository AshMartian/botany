import { chooseWorldTool } from './helpers/construction';
import { test, expect } from '@playwright/test';
test('plan a base, change priority and follow Terr-D from two ghosts to a live conveyor', async ({
  page,
}, info) => {
  test.setTimeout(160000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.route('**/mars/patch_29_29.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.alloc(128 * 128 * 2, 136),
    })
  );
  page.on('console', (m) => {
    if (/Unable to compile effect|Error compiling shader/i.test(m.text())) errors.push(m.text());
  });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();

  const depot = await page.evaluate(async () => {
    const f = '/src/stores/buildingStore.ts',
      p = '/src/stores/productionStore.ts';
    const b = (await import(f)).useBuildingStore(),
      production = (await import(p)).useProductionStore();
    const place = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer;
    const id = place('storage_depot_01', -15, 9);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id, place('hauler_01', 0, 13), place('solar_array_01', 13, 13)]);
    await production.load();
    return id;
  });
  const world = page.getByTestId('world-build-view'),
    button = (name: string) => world.getByRole('button', { name, exact: true });
  const open = async () => {
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyN');
    await expect(world).toBeVisible();
  };
  await open();
  async function ghost(x: number) {
    await button('Structures').click();
    await button('Center on player').click();
    const card = world.getByTestId('blueprint-replicator_01');
    await card.hover();
    await page.mouse.down();
    await page.mouse.move(x, 527, { steps: 9 });
    await page.mouse.up();
    await world.getByTestId('world-plan').click({ timeout: 8000 });
    const tracker = world.getByTestId('supply-tracker');
    await expect(tracker).toBeVisible();
    const id = await tracker.locator('[data-supply-site]').first().getAttribute('data-supply-site');
    if (!id) throw Error('No blueprint');
    await button('Back to Manage').click();
    return id;
  }
  const first = await ghost(248),
    second = await ghost(606);
  await chooseWorldTool(page, 'Conveyor');
  const pin = (id: string) => world.locator('[data-pin="' + id + '"]');
  await pin(first).click();
  await pin(second).click();
  await world.getByTestId('plan-run').click({ timeout: 7000 });
  await button('Track').click();
  const link = world.locator('[data-planned-run]');
  await expect(link).toBeVisible();
  const linkId = await link.getAttribute('data-planned-run');
  if (!linkId) throw Error('Missing planned run id');
  await button('Back to Manage').click();
  const jobs = world.locator('[data-order]');
  await expect(jobs).toHaveCount(3);
  await jobs
    .nth(1)
    .getByRole('button', { name: /Actions for/ })
    .click();
  await jobs.nth(1).getByTitle('Move up').click();
  await expect(jobs.first()).toHaveAttribute('data-order', second);
  await page.waitForFunction(() => window.scene.meshes.some((m) => m.metadata?.plannedRun));
  await page.screenshot({ path: info.outputPath('planned.png') });
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await open();
  await expect(jobs.first()).toHaveAttribute('data-order', second);
  await expect(link).toBeVisible();
  const sections = await page.evaluate(
    async ({ depot, linkId }) => {
      const p = '/src/stores/productionStore.ts',
        f = '/src/models/machines/Production.ts';
      const prod = (await import(p)).useProductionStore(),
        { unitFor } = await import(f);
      if (prod.data.lines?.length || !linkId) throw Error('Connection already live');
      const n = prod.data.lineSites[linkId].line.sections;
      if (
        !(await prod.transact((draft: any) => {
          unitFor(draft.production, depot).stock = { regolith: 6, iron: n, wire: n };
          return '';
        }))
      )
        throw Error(prod.message);
      return n;
    },
    { depot, linkId }
  );
  const advance = (mode: string) =>
    page.evaluate(
      async ({ mode, linkId }) => {
        const p = '/src/stores/productionStore.ts',
          r = '/src/services/RoverService.ts',
          b = '/src/stores/buildingStore.ts';
        const prod = (await import(p)).useProductionStore(),
          buildings = (await import(b)).useBuildingStore(),
          { sceneGroundNavigation } = await import(r);
        const truck = buildings.placedBuildings.find((v: any) => v.blueprintId === 'hauler_01').id;
        for (let i = 0; i < 170; i++) {
          const u = prod.data.units[truck];
          if (
            (mode === 'first' && u.cargo && u.motion?.path[u.motion.waypoint]) ||
            (mode === 'line' &&
              u.cargo &&
              u.destinationId === linkId &&
              u.motion?.path[u.motion.waypoint]) ||
            (mode === 'done' && !prod.data.lineSites?.[linkId])
          )
            break;
          while (prod.busy) await new Promise((r) => setTimeout(r, 8));
          await prod.tick(() => sceneGroundNavigation(window.scene));
          if (i % 8 === 7) await new Promise((r) => setTimeout(r, 96));
        }
        return {
          truck: prod.data.units[truck],
          live: prod.data.lines,
          sites: Object.keys(prod.data.worksites ?? {}),
          job: prod.data.lineSites?.[linkId],
          hauled: prod.data.hauled,
        };
      },
      { mode, linkId }
    );
  const trip = await advance('first');
  expect(trip.truck.destinationId, JSON.stringify(trip)).toBe(second);
  await expect(world.locator('path.supply-trail')).toHaveAttribute('d', /L/);
  await page.screenshot({ path: info.outputPath('priority.png') });
  const install = await advance('line');
  expect(install.truck.destinationId, JSON.stringify(install)).toBe(linkId);
  expect(install.sites).toHaveLength(0);
  expect(install.live ?? []).toHaveLength(0);
  await page.screenshot({ path: info.outputPath('install.png') });
  const done = await advance('done');
  expect(done.live, JSON.stringify(done)).toMatchObject([
    { kind: 'belt', from: first, to: second, id: linkId },
  ]);
  expect(done.hauled).toBe(6 + sections * 2);
  await expect(jobs).toHaveCount(0);
  await expect(world.locator('[data-route]')).toHaveCount(1);
  await page.waitForFunction(() => !window.scene.meshes.some((m) => m.metadata?.plannedRun));
  await page.screenshot({ path: info.outputPath('complete.png') });
  expect(errors).toEqual([]);
});

test('draw both utilities across empty terrain with no stock, buildings or truck', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/mars/patch_29_29.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.alloc(128 * 128 * 2, 136),
    })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  const world = page.getByTestId('world-build-view');
  const click = (name: string) =>
    world.getByRole('button', { name, exact: true }).click({ timeout: 8000 });
  async function mark(bp: string, x: number, y: number) {
    await click('Structures');
    await click('Center on player');
    const card = world.getByTestId('blueprint-' + bp);
    await card.hover();
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
    await world.getByTestId('world-plan').click({ timeout: 7500 });
    await click('Back to Manage');
  }
  await mark('solar_array_01', 250, 540);
  await mark('power_pylon_01', 610, 540);
  await mark('water_tank_01', 250, 284);
  await mark('pipe_joint_01', 610, 284);
  const jobs = world.locator('[data-order]');
  await expect(jobs).toHaveCount(4);
  for (const [kind, i] of [
    ['Wire', 0],
    ['Pipe', 2],
  ] as const) {
    const a = await jobs.nth(i).getAttribute('data-order'),
      b = await jobs.nth(i + 1).getAttribute('data-order');
    if (!(await world.getByRole('button', { name: kind, exact: true }).isVisible()))
      await click('Tools');
    await click(kind);
    const pin = (id: string | null) => world.locator('[data-pin="' + id + '"]');
    await pin(a).click({ timeout: 7000 });
    await pin(b).click({ timeout: 7000 });
    await expect(world.getByTestId('world-connect')).toHaveCount(0);
    await world.getByTestId('plan-run').click({ timeout: 7000 });
    await click('Back to Manage');
  }
  await expect(jobs).toHaveCount(6);
  await expect(world.locator('[data-planned-run]')).toHaveCount(2);
  await click('Center on player');
  await page.waitForFunction(
    () => window.scene.meshes.filter((m) => m.metadata?.plannedRun).length === 2
  );
  await expect(jobs.last()).toContainText('Needs');
  await page.screenshot({ path: info.outputPath('utilities.png') });
  expect(errors).toEqual([]);
});
