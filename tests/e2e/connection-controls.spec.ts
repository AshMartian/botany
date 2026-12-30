import { test, expect, type Page } from '@playwright/test';

async function start(page: Page) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.locator('#canvas').focus();
}
for (const kind of ['belt', 'pipe', 'wire']) {
  test('inspect and repair a ' + kind + ' in the walking view', async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => {
      errors.push(e.message);
    });
    await start(page);
    await page.evaluate(async (kind) => {
      const w = window as any,
        bp = '/src/stores/buildingStore.ts',
        pp = '/src/stores/productionStore.ts',
        mp = '/src/stores/machineStore.ts',
        cp = '/src/stores/colonyStore.ts';
      const b = (await import(bp)).useBuildingStore(),
        p = (await import(pp)).useProductionStore(),
        m = (await import(mp)).useMachineStore(),
        c = (await import(cp)).useColonyStore();
      const build = (s: string, x: number, z: number) =>
        w.__GAME_DEBUG__.placeBuildingNearPlayer(s, x, z);
      const supply = build(
        kind === 'belt' ? 'storage_depot_01' : kind === 'pipe' ? 'pipe_joint_01' : 'solar_array_01',
        -7,
        4
      );
      const receiver = build(
        kind === 'belt' ? 'replicator_01' : kind === 'pipe' ? 'water_tank_01' : 'excavator_01',
        kind === 'belt' ? 1 : 7,
        kind === 'belt' ? 12 : 4
      );
      const solar = build('solar_array_01', 8, -5),
        farm = build('hydroponics_01', -7, -5);
      await b.saveIrrigation([supply, receiver, solar, farm]);
      await p.load();
      c.data.names[supply] = 'West';
      c.data.names[receiver] = 'East';
      if (kind === 'pipe') {
        c.data.stored[receiver] = 10;
        c.data.food = 0;
      }
      if (
        !(await p.transact(({ production }: any) => {
          const line = {
            kind,
            id: 'span',
            from: supply,
            to: receiver,
            sections: 2,
            fast: false,
            item: kind === 'pipe' ? 'water' : 'regolith',
            paused: kind === 'belt',
            progress: 0,
            reserve: kind === 'belt' ? 6 : 0,
            bends: kind === 'belt' ? [{ x: 8, z: 0 }] : [],
          };
          production.lines = [line];
          if (kind === 'pipe') production.lines.push({ ...line, id: 'garden', to: farm });
          if (kind === 'belt') {
            production.units[supply] = { stock: { regolith: 6 }, batches: 0, progress: 0 };
            production.units[receiver] = {
              stock: {},
              batches: 1,
              recipeId: 'refine_iron',
              progress: 0,
            };
          }
          return '';
        }))
      )
        throw Error(p.message);
      if (kind === 'wire') m.toggleMachineEnabled(supply);
      const a = b.placedBuildings.find((s: any) => s.id === supply).position;
      const x = a.x + (kind === 'belt' ? 7.6 : 7),
        z = a.z + (kind === 'belt' ? 0.4 : 0);
      const y =
        w.terrainManager.sampleHeightAtEngine(x, z).y +
        (kind === 'belt' ? 0.36 : kind === 'pipe' ? 0.15 : 0.09);
      w.lookLine = {
        p,
        m,
        supply,
        receiver,
        x,
        y,
        z,
        head: w.scene.meshes.find((o: any) => o.name.startsWith('playerHead_')),
        foot: w.scene.meshes.find((o: any) => o.name.startsWith('playerFoot_')),
      };
    }, kind);
    await aim(page);
    const card = page.getByTestId('machine-glance');
    await expect(card).toContainText(
      kind === 'belt' ? 'Resume line' : kind === 'wire' ? 'Enable source' : '1 L/min'
    );
    await expect(page.getByTestId('line-endpoints')).toHaveText(
      kind === 'pipe' ? 'East → West' : 'West → East'
    );
    await page.screenshot({ path: info.outputPath(kind + '-inspect.png') });
    await page.keyboard.press('KeyE');
    if (kind === 'belt') {
      await expect(card).toContainText('Keep 5 at pickup');
      await page.waitForTimeout(650);
      await page.keyboard.press('KeyE');
      await expect(card).toContainText('1 per 4 s');
      await page.waitForFunction(() => !!(window as any).scene.getMeshByName('route-signal-span'));
      await page.waitForTimeout(1450);
      await page.screenshot({ path: info.outputPath('belt-live.png') });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const { p, receiver } = (window as any).lookLine;
            return p.data.units[receiver].stock.regolith;
          })
        )
        .toBe(1);
    } else if (kind === 'wire') await expect(card).toContainText('Live');
    else await expect(card).toContainText('Resume line');
    await page.waitForTimeout(650);
    await page.keyboard.press('KeyF');
    await expect(page.getByTestId('world-connect')).toHaveText('Save changes');
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const bp = '/src/stores/buildingStore.ts';
          return (await import(bp)).useBuildingStore().worldBuild?.editId;
        })
      )
      .toBe('span');
    expect(errors).toEqual([]);
  });
}

async function aim(page: Page) {
  await page.waitForFunction(() => {
    const w = window as any,
      { x, y, z, head, foot } = w.lookLine,
      cam = w.scene.activeCamera;
    const d = cam.position.scale(-1).addInPlaceFromFloats(x, y, z);
    const yaw = Math.atan2(d.x, d.z) - cam.rotation.y,
      pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z)) - cam.rotation.x;
    if (Math.abs(yaw) + Math.abs(pitch) < 0.002) return true;
    foot.rotation.y = cam.rotation.y + yaw * 1.6;
    head.rotation.x = cam.rotation.x + pitch * 1.65;
    return false;
  });
}

test('inspect the rollers inside a factory and restart the selected belt', async ({
  page,
}, info) => {
  await start(page);
  await page.evaluate(async () => {
    const w = window as any,
      bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      sp = '/src/models/machines/FactoryStarters.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore();
    const id = w.__GAME_DEBUG__.placeBuildingNearPlayer('industrial_factory_01', 0, 1);
    await b.saveIrrigation([id]);
    await p.load();
    const { bays, belts } = (await import(sp)).starterLine('wire');
    belts[0].off = true;
    if (
      !(await p.transact(({ production }: any) => {
        production.units[id] = { stock: {}, batches: 0, progress: 0, bays, belts };
        return 'Installed';
      }))
    )
      throw Error(p.message);
    w.floorTest = { p, id };
  });
  await page.waitForFunction(
    () => {
      const w = window as any,
        { id } = w.floorTest;
      const frame = w.scene.meshes.find(
        (o: any) => o.metadata?.internalConveyor && o.metadata.buildingId === id
      );
      if (!frame) return false;
      const foot = w.scene.meshes.find((o: any) => o.name.startsWith('playerFoot_')),
        V = foot.position.constructor;
      const { x, y, z } = V.TransformCoordinates(
        new V(1.28, 1.14, 1.4),
        frame.parent.getWorldMatrix()
      );
      w.lookLine = {
        x,
        y,
        z,
        foot,
        head: w.scene.meshes.find((o: any) => o.name.startsWith('playerHead_')),
      };
      return true;
    },
    null,
    { timeout: 15000 }
  );
  await aim(page);
  const card = page.getByTestId('machine-glance');
  await expect(card).toContainText('Resume belt', { timeout: 7500 });
  await page.screenshot({ path: info.outputPath('internal.png') });
  await page.keyboard.press('KeyE');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { p, id } = (window as any).floorTest;
        return !!p.data.units[id].belts[0].off;
      })
    )
    .toBe(false);
  await page.waitForTimeout(650);
  await page.keyboard.press('KeyF');
  await expect(page.getByTestId('factory-belts').locator('.focused')).toContainText('Iron');
});
