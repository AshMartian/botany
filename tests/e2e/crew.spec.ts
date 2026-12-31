import { test, expect } from '@playwright/test';
test('crew imports and legacy player saves leave Terr-A in the workshop chassis', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    console.log(error.stack);
    errors.push(error.message);
  });
  await page.goto('/');
  const enter = async () => {
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.getByTestId('field-survey')).toBeVisible();
  };
  await enter();
  await page.keyboard.press('KeyT');
  await page.getByRole('button', { name: 'Colony', exact: true }).click();
  await page.locator('summary').filter({ hasText: 'Character rigs' }).click();
  const file = 'public/resources/graphics/characters/Haven-Crew.glb';
  await expect(page.getByRole('button', { name: 'Player wardrobe' })).toHaveCount(0);
  await expect(page.getByTestId('rig-player')).toHaveCount(0);
  await expect(page.getByTestId('suit-player-Ares Survey')).toHaveCount(0);
  const shared = page.getByTestId('rig-colonists');
  await page.getByTestId('suit-colonists-Ares Survey').click();
  await expect(shared.locator('../..')).toContainText('Ares-Survey.glb');
  await shared.setInputFiles(file);
  await expect(shared.locator('../..')).toContainText('Haven-Crew.glb');
  await shared.setInputFiles({
    name: 'invalid.glb',
    mimeType: 'model/gltf-binary',
    buffer: Buffer.from('bad'),
  });
  await expect(page.getByText('Select a binary', { exact: false })).toBeVisible();
  await page.getByText('Robot workshop', { exact: false }).click();
  await page.locator('#terr-a-width').fill('120');
  await page.keyboard.press('Escape');
  // Simulate a previous release with a valid human GLB saved for the player.
  await page.evaluate(async () => {
    const request = indexedDB.open('terraform-crew');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction('models', 'readwrite');
    const store = tx.objectStore('models');
    const crew = store.get('colonists');
    crew.onsuccess = () => store.put(crew.result, 'player');
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  });
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('game-buildings');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('placed-structures', 'readwrite');
    for (const [id, blueprintId, x, z] of [
      ['wind', 'wind_turbine_01', 14, 8],
      ['tank', 'water_tank_01', -7, 8],
      ['dome', 'habitat_dome_01', 0, 8],
    ]) {
      const y = (window as any).terrainManager.sampleHeightAtEngine(x, z)?.y ?? 0;
      tx.objectStore('placed-structures').put({
        id,
        blueprintId,
        position: { x, y, z },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: 'fixture',
      });
    }
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  });
  await page.evaluate(async () => {
    const colony = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get('colony');
    if (!(await colony.edit((d: any) => {
      Object.assign(d, { settlers: 1, stored: { tank: 20 }, food: 10 });
    }))) throw Error(colony.message);
  });
  await page.reload();
  await enter();
  const active = () =>
    page.evaluate(() => {
      const scene = (window as any).scene;
      return ['Terr-A', 'Colonist 1'].map((name) =>
        scene
          .getTransformNodeByName(name)
          ?.getChildMeshes()
          .some((m: any) => m.isEnabled() && m.skeleton)
      );
    });
  await expect.poll(active).toEqual([true, true]);
  const chassis = () =>
    page.evaluate(() => {
      const scene = (window as any).scene;
      const mesh = scene.getMeshByName('Terr-A chassis');
      return [
        mesh?.isEnabled(),
        mesh?.metadata.frame.width,
        !!scene.getTransformNodeByName('Terr-A imported rig'),
      ];
    });
  await expect.poll(chassis).toEqual([true, 120, false]);
  await page.screenshot({ path: info.outputPath('crew.png') });
  // Optional art-review plate in the game renderer. Keep gameplay captures unmodified.
  if (process.env.SUIT_PORTRAIT) {
    const style = await page.addStyleTag({
      content: '#level > :not(canvas),body > :not(#app){visibility:hidden !important}',
    });
    await page.evaluate(() => {
      const scene = (window as any).scene;
      const pilot = scene.meshes.find((m: any) => m.name.startsWith('characterRoot_'));
      const resident = scene.getTransformNodeByName('Colonist 1');
      const origin = pilot.position.clone();
      const yaw = pilot.rotation.y;
      const original = scene.activeCamera;
      const lens = original.clone('Suit inspection');
      lens.position.copyFromFloats(origin.x, origin.y + 1.07, origin.z - 3.25);
      lens.rotation.copyFromFloats(0.035, 0, 0);
      lens.fov = 0.66;
      const key = scene.getLightById('MainDirectionLight')?.clone('Photo fill');
      if (key) {
        key.direction.copyFromFloats(-0.55, -0.7, 0.9).normalize();
        key.intensity = 2.2;
      }
      scene.activeCamera = lens;
      const pose = scene.onBeforeRenderObservable.add(() => {
        pilot.position.copyFromFloats(origin.x - 0.59, origin.y, origin.z);
        resident.position.copyFromFloats(origin.x + 0.59, origin.y, origin.z);
        pilot.rotation.y = Math.PI - 0.31;
        resident.rotation.y = Math.PI + 0.31;
      });
      (window as any).endPortrait = () => {
        scene.onBeforeRenderObservable.remove(pose);
        pilot.rotation.y = yaw;
        scene.activeCamera = original;
        key?.dispose();
        lens.dispose();
      };
    });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    await page.screenshot({ path: info.outputPath('portrait.png') });
    await page.evaluate(() => (window as any).endPortrait());
    await style.evaluate((el) => el.parentNode?.removeChild(el));
  }
  await page.keyboard.press('KeyT');
  await page.getByRole('button', { name: 'Colony', exact: true }).click();
  await page.locator('summary').filter({ hasText: 'Character rigs' }).click();
  await page.getByRole('button', { name: 'Restore default' }).first().click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).scene.getTransformNodeByName('Terr-A').isEnabled())
    )
    .toBe(true);
  await page.getByText('Individual residents', { exact: false }).click();
  await page.getByTestId('customize-resident1').click();
  await page.getByRole('button', { name: 'Equip suit' }).click();
  await expect(page.getByText(/001-engineer-.*glb/)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !!(window as any).scene.getMeshByName('Colonist 1 visor'));

  await page.waitForFunction(
    () => (window as any).scene.getMeshByName('Colonist 1 visor')?.isEnabled(),
    null,
    { timeout: 65000 }
  );

  await page.waitForFunction(
    () => (window as any).scene.getMeshByName('Colonist 1 visor')?.isEnabled() === false,
    null,
    { timeout: 65000 }
  );
  expect(await chassis()).toEqual([true, 120, false]);
  expect(errors).toEqual([]);
});
