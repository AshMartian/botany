import { expect, test, type Page } from '@playwright/test';

async function start(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem(
      'terraform-colony-v1',
      JSON.stringify({
        xp: 50,
        dug: true,
        green: true,
        landed: true,
        shoulders: 'Bastion',
        core: 'Seismic',
        right: 'Auger',
      })
    )
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory');
    const s = w.scene;
    const foot = s.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    w.field = {
      s,
      foot,
      inv,
      move: stores.get('player').selfPlayer.move,
      colony: stores.get('colony'),
      shell: s.getMeshByName('Terr-A chassis'),
    };
    for (const id of [
      'pickaxe',
      'shovel',
      'nutrient_can',
      'glide_wings',
      'jetpack',
      'jetpack_mk2',
      'impact_armor',
    ]) {
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId(id));
    }
    s.getEngine().getRenderingCanvas().focus();
  });
  await page.waitForFunction(() => !(window as any).field.move.isFlying);
}

test('equips real shell fittings, boosts a jump, hovers, recharges and opens the wings', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await start(page);
  await page.keyboard.press('KeyI');
  const preview = page.locator('.fittings canvas');
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      preview.evaluate(
        (c: any) =>
          c
            .getContext('2d')
            .getImageData(0, 0, c.width, c.height)
            .data.filter((x: number, i: number) => i % 4 === 3 && x > 0).length
      )
    )
    .toBeGreaterThan(9000);
  const equip = async (name: string) => {
    await page.locator('.inventory-slot img[alt="' + name + '"]').click();
    await page.locator('.gear-action button').click();
    await expect(page.getByRole('button', { name: 'Unequip ' + name, exact: true })).toBeVisible();
  };
  await equip('Pickaxe');
  await equip('Survey Shovel');
  await equip('Jetpack II');
  await equip('Impact Armor');
  const fittings = () => page.evaluate(() => (window as any).field.shell.metadata.frame.gear);
  await expect
    .poll(fittings)
    .toMatchObject({ hand: 'shovel', back: 'jetpack_mk2', armor: 'impact_armor' });
  await page.keyboard.press('Escape');
  await page.locator('#canvas').focus();
  await page.keyboard.press('Digit1');
  await expect.poll(fittings).toMatchObject({ hand: 'pickaxe' });
  const origin = await page.evaluate(() => (window as any).field.foot.position.y);
  await page.keyboard.down('Space');
  await page.waitForFunction(() => (window as any).field.inv.hovering);
  const flying = await page.evaluate(() => {
    const { foot, inv } = (window as any).field;
    return { height: foot.position.y, fuel: inv.fuel };
  });
  expect(flying.height - origin).toBeGreaterThan(6.4);
  await page.waitForFunction((fuel) => (window as any).field.inv.fuel < fuel - 0.08, flying.fuel);
  expect(await page.evaluate(() => (window as any).field.foot.position.y)).toBeCloseTo(
    flying.height,
    1
  );
  await page.keyboard.up('Space');
  await page.waitForFunction(() => !(window as any).field.move.isFlying);
  const fuel = await page.evaluate(() => (window as any).field.inv.fuel);
  await page.waitForFunction((f) => (window as any).field.inv.fuel > f + 0.02, fuel);
  await page.keyboard.press('KeyI');
  await equip('Glide Wings');
  await page.keyboard.press('Escape');
  await page.locator('#canvas').focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => (window as any).field.shell.metadata.frame.gear.gliding);
  expect(
    await page.evaluate(() => (window as any).field.move.speedGravity * 60)
  ).toBeLessThanOrEqual(3.01);
  await page.waitForFunction(() => !(window as any).field.move.isFlying);
  await expect.poll(fittings).toMatchObject({ back: 'glide_wings', gliding: false });
  expect(errors).toEqual([]);
});

test('keeps skinned hand and tool vertices above a cross slope, bracing beside a wall', async ({
  page,
}) => {
  test.setTimeout(100000);
  await start(page);
  await page.evaluate(() => {
    const w = window as any;
    w.field.origin = w.field.foot.position.clone();
    if (!w.__GAME_DEBUG__.sculptSlopeAtPlayer(2, 0, 6, 1.45)) throw Error('Slope unavailable');
  });
  for (const [width, left, hand, wall] of [
    [130, 'Auger', 'shovel', false],
    [80, 'Scanner', 'pickaxe', false],
    [100, 'Clamp', 'nutrient_can', false],
    [130, 'Auger', '', false],
    [120, 'Clamp', 'shovel', true],
  ] as const) {
    const result = await page.evaluate(
      async ({ width, left, hand, wall }) => {
        const w = window as any;
        const { s, foot, shell, inv, move, colony, origin } = w.field;
        Object.assign(colony.data, {
          width,
          left,
          arms: width,
          boots: width,
          hips: width,
          legs: width,
          head: width,
        });
        if (hand) await inv.equipItem(inv.currentPlayerId, inv.getItemById(hand).stackId);
        else inv.setActiveHotbarSlot(8);
        await inv.equipItem(inv.currentPlayerId, inv.getItemById('jetpack_mk2').stackId);
        await inv.equipItem(
          inv.currentPlayerId,
          inv.getItemById('impact_armor').stackId,
          width !== 130
        );
        const height = (x: number, z: number) => w.terrainManager.sampleHeightAtEngine(x, z).y;
        foot.position.copyFrom(origin);
        const { x, z } = origin;
        foot.position.y = height(x, z) + 0.98;
        if (wall) {
          const block = foot.clone('landing obstacle');
          block.scaling.x = 4;
          block.position.z += 1.13;
          block.checkCollisions = true;
          block.computeWorldMatrix(true);
        }
        const frame = () =>
          new Promise<void>((resolve) => s.onAfterRenderObservable.addOnce(() => resolve()));
        for (let i = 0; i < 15; i++) await frame();
        const hands = new Set(
          shell.skeleton.bones
            .filter((b: any) => b.name.includes('Hand'))
            .map((b: any) => b.getIndex())
        );
        const layers = s.meshes
          .filter((m: any) => m.skeleton && m.name.startsWith('Terr-A '))
          .map((mesh: any) => {
            const joints = mesh.getVerticesData('matricesIndices');
            const indices = [];
            for (let j = 0; j < joints.length; j += 4)
              if (hands.has(joints[j])) indices.push((j / 4) * 3);
            return { mesh, indices };
          });
        let clearance = Infinity,
          obstacleGap = Infinity,
          rolled = false,
          elapsed = 0,
          contact = 0;
        foot.position.y += 12;
        const p = origin.clone();
        while (elapsed < 5500) {
          await frame();
          elapsed += Math.min(65, s.getEngine().getDeltaTime());
          if (foot.position.y > height(foot.position.x, foot.position.z) + 1.35) continue;
          if (!contact) contact = elapsed;
          rolled ||= move.rollSpeed > 1;
          for (const { mesh, indices } of layers) {
            const vertices = mesh.getPositionData(true);
            for (const k of indices) {
              p.constructor.TransformCoordinatesFromFloatsToRef(
                vertices[k],
                vertices[k + 1],
                vertices[k + 2],
                mesh.getWorldMatrix(),
                p
              );
              if (wall) obstacleGap = Math.min(obstacleGap, z + 0.83 - p.z);
              clearance = Math.min(clearance, p.y - height(p.x, p.z));
            }
          }
          if (elapsed - contact > 1150) break;
        }
        return {
          slope: height(x + 0.5, z) - height(x - 0.5, z),
          clearance,
          obstacleGap,
          recovered: move.rollSpeed === 0,
          rolled,
          travel: Math.hypot(foot.position.x - x, foot.position.z - z),
        };
      },
      { width, left, hand, wall }
    );
    expect(result.slope).toBeGreaterThan(0.15);
    expect(result.recovered).toBe(true);
    expect(result.rolled).toBe(!wall);
    expect(Number.isFinite(result.clearance)).toBe(true);
    expect(result.clearance).toBeGreaterThan(0.002);
    if (wall) {
      expect(result.obstacleGap).toBeGreaterThan(0);
      expect(result.travel).toBeLessThan(0.2);
    } else expect(result.travel).toBeGreaterThan(0.9);
  }
});
