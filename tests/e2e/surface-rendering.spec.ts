import { expect, test } from '@playwright/test';

test('a seeded vent and sunlit base survive live quality changes', async ({ page }, info) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /shader|compilation|webgl|invalid_operation/i.test(msg.text()))
      errors.push(msg.text());
  });
  const patch = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < patch.length; i += 2) patch.writeUInt16LE(32768, i);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      body: patch,
    })
  );
  await page.goto('/?quality=high');
  await page.locator('.play .button').first().click();
  const ready = () =>
    page.waitForFunction(
      () => {
        const state = (window as any).__GAME_DEBUG__?.getState();
        return state?.isPlayerSpawned && !state.isWorldLoading && window.scene.isReady();
      },
      null,
      { timeout: 60000 }
    );
  await ready();
  await page.evaluate(async () => {
    const camera = window.scene.activeCamera;
    if (!camera || !window.game) throw Error('Expected a loaded game with a surface camera');
    const V = camera.position.constructor as any;
    // This temperate patch contains a seeded ice vent ~3.6 metres in front of spawn.
    await window.game.teleportToVirtualPosition(new V(9160, 0, 4520));
  });
  await ready();
  await page.evaluate(() => {
    const debug = (window as any).__GAME_DEBUG__;
    debug.placeBuildingNearPlayer('water_tank_01', 3, 5);
    debug.placeBuildingNearPlayer('hydroponics_01', -4, 7);
    debug.placeBuildingNearPlayer('wind_turbine_01', 4.2, 10);
  });
  await page.waitForFunction(() => window.scene.meshes.some((m) => m.metadata?.buildingId));
  await ready();
  const check = async (quality: string) => {
    const high = quality === 'high',
      effects = quality !== 'low';
    await page.waitForFunction(
      (expected) => {
        const s = window.scene;
        const pool = s.getMeshByName('resource_water_71_35_0_pool');
        return (
          s.isReady() &&
          !!pool &&
          pool.isEnabled() === expected.effects &&
          (pool.material?.name === 'Vent reflection') === expected.high &&
          s.shadowsEnabled === expected.effects
        );
      },
      { effects, high }
    );
    const view = await page.evaluate(() => {
      const s = window.scene;
      const map = window.shadowGenerator.getShadowMap();
      if (!map?.renderList || !map.getCustomRenderList) throw Error('No directional shadow map');
      const casters = map.getCustomRenderList(0, map.renderList, map.renderList.length) ?? [];
      const player = s.getMaterialByName('Terr-A paint') as any;
      const tank = s.meshes.filter(
        (m) => m.metadata?.buildingId?.includes('water_tank_01') && m.getTotalVertices() > 0
      );
      return {
        bloom: s.getGlowLayerByName('glow')?.isEnabled,
        detail: player?.detailMap.isEnabled,
        tone: s.imageProcessingConfiguration.toneMappingEnabled,
        atmosphere: !!player?.pluginManager?.getPlugin('MarsHeightFog'),
        receiver: s.getMeshByName('terrain_chunk_71_35')?.receiveShadows,
        building: tank.length > 0 && tank.every((m) => m.receiveShadows && casters.includes(m)),
        mirrors: s.textures.filter((t) => t.name === 'Vent planar reflection').length,
        tankDetail: tank.some((m) => (m.material as any)?.detailMap?.isEnabled),
        leaves: s.meshes.some(
          (m) => m.name.endsWith('_leaf') && (m.material as any)?.subSurface?.isTranslucencyEnabled
        ),
      };
    });
    expect(view).toMatchObject({
      bloom: high,
      detail: effects,
      tankDetail: effects,
      leaves: high,
      tone: true,
      atmosphere: true,
      receiver: true,
      mirrors: 1,
    });
    if (effects) expect(view.building).toBe(true);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.scene.meshes.some((m) => m.name.startsWith('scree_') && m.isEnabled())
        )
      )
      .toBe(effects);
  };
  await check('high');
  await page.screenshot({ path: info.outputPath('sunlit-base.png') });
  await page.keyboard.press('F8');
  const quality = page.getByLabel('Rendering quality');
  for (const level of ['low', 'balanced', 'high']) {
    await quality.selectOption(level);
    await check(level);
  }
  await page.keyboard.press('F8');
  await page.addStyleTag({
    content: '#level > :not(canvas),body > :not(#app){visibility:hidden !important}',
  });
  await page.evaluate(() => {
    const scene = window.scene;
    const pool = scene.getMeshByName('resource_water_71_35_0_pool')!;
    const centre = pool.getAbsolutePosition().clone();
    const Camera = scene.activeCamera!.constructor as any;
    const eye = new Camera(
      'Vent inspection',
      centre.clone().addInPlaceFromFloats(0.31, 1.36, -1.46),
      scene
    );
    eye.minZ = 0.04;
    eye.fov = 0.83;
    eye.setTarget(centre);
    scene.activeCamera = eye;
  });
  await ready();
  await page.waitForFunction(
    () => {
      const s = window.scene;
      const vent = s.getMeshByName('resource_water_71_35_0')!;
      return (
        vent.subMeshes[0]?.effect?.defines?.includes('#define TT_VENT_CAUSTICS') &&
        s.getMeshByName('resource_water_71_35_0_pool')?.material?.name === 'Vent reflection'
      );
    },
    null,
    { timeout: 12000 }
  );
  const vent = await page.evaluate(() => {
    const s = window.scene;
    const pool = s.getMeshByName('resource_water_71_35_0_pool')!;
    const mirror = (pool.material as any).reflectionTexture;
    const reflected = mirror.getCustomRenderList();
    return {
      width: mirror.getSize().width,
      count: reflected.length,
      interval: mirror.refreshRate,
      self: reflected.some((m: any) => m === pool || m === pool.parent),
      offset: Math.abs(mirror.mirrorPlane.d - pool.getAbsolutePosition().y),
      fog: s
        .getMeshByName('resource_water_71_35_0')
        ?.subMeshes[0]?.effect?.defines?.includes('#define TT_FOG_BANKS'),
    };
  });
  expect(vent).toMatchObject({ width: 192, interval: 3, self: false, fog: true });
  expect(vent.offset).toBeLessThan(0.001);
  expect(vent.count).toBeGreaterThan(0);
  expect(vent.count).toBeLessThanOrEqual(32);
  await page.screenshot({ path: info.outputPath('vent.png') });
  await page.waitForTimeout(800);
  await page.screenshot({ path: info.outputPath('vent-later.png') });
  expect(errors).toEqual([]);
});
