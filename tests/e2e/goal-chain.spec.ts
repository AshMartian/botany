import { expect, test } from '@playwright/test';
import { ready } from './helpers/excavatorReview';

// Seeded hardware and survey, live terrain cuts and powered production clock.
// The review camera observes the rig without changing its transforms.
test('one wafer goal starts the drill, ore belt, refinery and rover', async ({ page }, info) => {
  test.setTimeout(360000);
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
  const network = await page.evaluate(async () => {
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
    const mill = debug.placeBuildingNearPlayer('refinery_01', x - 10, z);
    const bench = debug.placeBuildingNearPlayer('replicator_01', x - 24, z);
    const truck = debug.placeBuildingNearPlayer('hauler_01', x - 18, z + 7);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id, ...wind, mill, bench, truck]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      production.ore = core.discoverOre(core.newOreState(), [d]);
      production.lines = [
        {
          from: id,
          to: mill,
          item: 'silica_ore',
          auto: true,
          id: 'ore-belt',
          kind: 'belt',
          paused: false,
          fast: false,
          reserve: 0,
          sections: 3,
          bends: [],
          progress: 0,
        },
      ];
      return '';
    });
    if (!ok) throw Error(p.message);
    (await import(base + 'machineStore.ts')).useMachineStore().openMachine(bench, 'replicator_01');
    return { mill, bench, truck, id, deposit: d.id };
  });
  const orders = page.getByTestId('replicator-orders');
  await orders.getByRole('combobox', { name: 'Automatic recipe' }).click();
  await page.locator('[role=option][data-value=craft_silicon_wafer]').click();
  await orders.getByRole('button', { name: 'Start auto goal' }).click();
  const sample = () =>
    page.evaluate(async ({ mill, bench, truck, id, deposit }) => {
      const path = '/src/stores/productionStore.ts';
      const s = (await import(path)).useProductionStore().data,
        u = s.units;
      return {
        goal: u[bench]?.goal?.status,
        bench: u[bench]?.stock,
        truck: u[truck]?.status,
        drill: u[id]?.status,
        ore: s.ore.deposits[deposit].spent,
        rig: u[id]?.stock,
        haul: s.hauled,
        line: s.lines[0].status,
        mill: u[mill]?.stock,
        remaining: u[bench]?.goal?.remaining,
      };
    }, network);
  let last = '';
  await expect
    .poll(
      async () => {
        const shot = await sample();
        if (JSON.stringify(shot) !== last) console.log((last = JSON.stringify(shot)));
        return shot;
      },
      { timeout: 300000, intervals: [2000] }
    )
    .toMatchObject({ remaining: 0, ore: 4, haul: 2, bench: { silicon_wafer: 2 } });
  expect(errors).toEqual([]);
});
