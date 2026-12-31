import { expect, test } from '@playwright/test';
import { ready } from './helpers/excavatorReview';

// Seeded hardware and survey, live terrain cuts and powered production clock.
// The review camera observes the rig without changing its transforms.
test('Terr-C follows the physical ore bore and returns its load to the fixed dock', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/?quality=balanced');
  await page.locator('.play .button').first().click();
  await ready(page);
  const id = await page.evaluate(async () => {
    const base = '/src/stores/',
      terrain = '/src/models/terrain/';
    const debug = (window as any).__GAME_DEBUG__,
      b = (await import(base + 'buildingStore.ts')).useBuildingStore(),
      p = (await import(base + 'productionStore.ts')).useProductionStore(),
      player = (await import(base + 'playerStore.ts')).usePlayerStore(),
      core = await import(terrain + 'UndergroundOre.ts'),
      coord = await import(terrain + 'OreCoordinates.ts');
    const scene = window.scene,
      foot = scene.getMeshByName('playerFoot_' + player.selfPlayerId)!.position;
    const point = coord.engineToOre(foot);
    const local = { x: point.x, y: point.y, z: point.z };
    const seam = core
      .candidatesNear(local, 60, () => point.y, coord.activeOreFrame())
      .filter((d: any) => d.itemId === 'silica_ore')
      .map((d: any) => {
        const q = coord.oreToEngine(d),
          x = q.x - 7 - foot.x,
          z = q.z - foot.z;
        return { d, x, z, range: Math.hypot(x, z) };
      })
      .filter((s: any) => s.range > 9)
      .sort((a: any, b: any) => a.range - b.range)[0];
    const { x, z, d } = seam;
    const id = debug.placeBuildingNearPlayer('excavator_01', x, z);
    const wind = [-1, 1].map((sign) =>
      debug.placeBuildingNearPlayer('wind_turbine_01', x - 7, z + sign * 11)
    );
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id, ...wind]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      production.ore = core.discoverOre(core.newOreState(), [d]);
      production.units[id] = { stock: {}, batches: 0, progress: 0, oreDepositId: d.id };
      return '';
    });
    if (!ok) throw Error(p.message);
    const V = scene.activeCamera!.position.constructor as any;
    const camera = new (scene.activeCamera!.constructor as any)(
      'ore-review',
      new V(foot.x + x + 4, foot.y + 5.1, foot.z + z + 7.5),
      scene
    );
    camera.setTarget(new V(foot.x + x + 2.3, foot.y + 0.43, foot.z + z));
    camera.minZ = 0.1;
    scene.activeCamera = camera;
    return id as string;
  });
  const sample = () =>
    page.evaluate((id) => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const state = stores.get('production').data,
        unit = state.units[id];
      const pref = 'placed_' + id + '_',
        node = (suffix: string) => window.scene.getTransformNodeByName(pref + suffix);
      const drive = node('auger_drive'),
        chuck = node('chuck'),
        crawler = node('crawler'),
        station = node('root');
      if (!drive || !chuck || !crawler || !station) return { status: unit.status };
      const base = station.getAbsolutePosition();
      return {
        status: unit.status,
        phase: unit.drill?.phase,
        stock: unit.stock.silica_ore ?? 0,
        cursor: unit.oreCursor ?? 0,
        spent: state.ore.deposits[unit.oreDepositId]?.spent,
        tracks: crawler.getAbsolutePosition().x - base.x,
        head: chuck.getAbsolutePosition().x - base.x,
        drill: drive.getAbsolutePosition().y - base.y,
        load: window.scene.getMeshByName(pref + 'ore_cargo')?.isEnabled(),
        volume: state.excavation?.removedVolume ?? 0,
        lamp: crawler.getChildMeshes().some((mesh) => mesh.metadata?.machineSignal),
        spin: drive.rotation.y,
        progress: unit.progress,
      };
    }, id);
  await expect.poll(sample, { timeout: 65000 }).toMatchObject({
    phase: 'boring',
    lamp: true,
    cursor: 1,
    head: expect.closeTo(4, 1),
    tracks: expect.closeTo(1.3, 1),
  });
  await page.waitForFunction(() =>
    window.scene.meshes.some((m) => m.metadata?.volumetricTerrain && m.isReady(true))
  );
  await page.screenshot({ path: info.outputPath('boring.png') });
  const onSite = await sample();
  expect(onSite.volume).toBeGreaterThan(0);
  expect(onSite.stock).toBe(0);
  await expect
    .poll(sample, { timeout: 65000, intervals: [100, 200] })
    .toMatchObject({ phase: 'return', stock: 0, spent: 1, load: true });
  await page.screenshot({ path: info.outputPath('return.png') });
  await expect
    .poll(sample, { timeout: 10000, intervals: [100, 200] })
    .toMatchObject({ stock: 1, tracks: expect.closeTo(0, 1), load: false });
  await page.screenshot({ path: info.outputPath('docked.png') });
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
    id
  );
  await expect(page.getByTestId('excavator-work-panel')).toBeVisible();
  await expect.poll(sample, { timeout: 12000 }).toMatchObject({ phase: 'boring', stock: 1 });
  await page.screenshot({ path: info.outputPath('active-panel.png') });
  expect(errors).toEqual([]);
});
