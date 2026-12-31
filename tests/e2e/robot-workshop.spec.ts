import { test, expect, type Page } from '@playwright/test';

async function expand(page: Page, id: string) {
  const area = page.locator('[data-part="' + id + '"]');
  if (!(await area.evaluate((e) => (e as HTMLDetailsElement).open)))
    await page.locator('[data-edit="' + id + '"]').click();
}

async function openWorkshop(page: Page) {
  await page.goto('/');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.keyboard.press('KeyT');
  await expect(page.getByRole('slider', { name: 'Edge rounding' })).toBeVisible();
  await expect(page.getByTestId('excavation-panel')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-modal', 'false');
}

test('inspect a live robot, move, orbit, and reload a named favorite', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openWorkshop(page);
  const panel = page.getByRole('dialog');
  const slider = page.getByRole('slider', { name: 'Chest width' });
  const position = () =>
    page.evaluate(() => {
      const s = (window as any).scene;
      const mesh = s.getMeshByName('Terr-A chassis');
      const joint = (name: string) =>
        mesh.skeleton.bones.find((b: any) => b.name.endsWith(':' + name)).getTransformNode();
      return {
        shoulder: joint('LeftShoulder').position.x,
        hip: joint('LeftUpLeg').position.x,
        z: s.meshes.find((m: any) => m.name.startsWith('playerFoot_')).position.z,
        yaw: s.activeCamera.rotation.y,
        width: mesh.metadata.frame.width,
      };
    });
  const base = await position();
  await expand(page, 'pelvis');
  await page.locator('#terr-a-hips').fill('115');
  await expand(page, 'chest');
  await slider.press('End');
  await panel.getByRole('button', { name: /Reset Chest width/ }).click();
  await expect(slider).toHaveValue('100');
  await panel.getByRole('button', { name: /Undo/ }).click();
  await expect(slider).toHaveValue('130');
  await expect.poll(async () => (await position()).width).toBe(130);
  await expect.poll(async () => (await position()).shoulder).toBeGreaterThan(base.shoulder + 5);
  expect((await position()).hip).toBeGreaterThan(base.hip);
  await page.keyboard.down('KeyC');
  await page.keyboard.down('KeyW');
  await expect.poll(async () => (await position()).z).toBeGreaterThan(base.z + 0.5);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyC');
  const name = page.getByLabel('Design name');
  await name.pressSequentially('WASD');
  await expect(name).toHaveValue('WASD');
  expect(await page.evaluate(() => (window as any).__GAME_DEBUG__.getInputState().isMoving)).toBe(
    false
  );
  await page.mouse.click(920, 400);
  await expect(name).not.toBeFocused();
  await page.mouse.move(720, 420);
  await page.mouse.down();
  await page.mouse.move(1113, 420, { steps: 15 });
  await page.mouse.up();
  await expect.poll(async () => (await position()).yaw).toBeGreaterThan(base.yaw + 2.9);
  await expect(panel).toBeVisible();
  expect(await page.evaluate(() => !!document.pointerLockElement)).toBe(false);
  await panel.locator('.machine-content').evaluate((el) => el.scrollTo(0, 0));
  await page.screenshot({ path: info.outputPath('chassis.png') });
  await page.getByLabel('Design name').fill('Dawn');
  await page.getByRole('button', { name: 'Save favorite' }).click();
  await page.getByRole('button', { name: 'Load Dawn' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('workshop.png') });
  await expand(page, 'chest');
  await slider.fill('86');
  await expect(panel.locator('.workshop').getByText(/GLB/)).toHaveCount(0);
  await expect(panel.locator('.workshop input[type=file]')).toHaveCount(0);
  await expect(slider).toHaveValue('86');
  await openWorkshop(page);
  await expect(slider).toHaveValue('86');
  await page.getByRole('button', { name: 'Load Dawn' }).click();
  await expect(slider).toHaveValue('130');
  await expect.poll(async () => (await position()).shoulder).toBeGreaterThan(base.shoulder + 5);
  await slider.fill('100');
  await page.getByLabel('Design name').fill('Dawn');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Update favorite' }).click();
  await expect(page.getByRole('button', { name: 'Load Dawn' })).toHaveCount(1);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Remove Dawn' }).click();
  await expect(page.getByRole('button', { name: 'Load Dawn' })).toHaveCount(0);
  await page.mouse.move(810, 400);
  await page.mouse.down();
  await page.mouse.move(810, 140, { steps: 12 });
  await page.mouse.up();
  const low = () =>
    page.evaluate(() => {
      const w = window as any,
        s = w.scene,
        cam = s.activeCamera,
        p = cam.position;
      const terrain = w.terrainManager.sampleHeightAtEngine(p.x, p.z);
      const root = s.meshes.find((m: any) => m.name.startsWith('characterRoot_'));
      const focus = root.position.clone();
      focus.y += 0.95;
      return {
        pitch: cam.rotation.x,
        clearance: p.y - terrain.y,
        distance: focus.subtract(p).length(),
        visible: cam.isInFrustum(s.getMeshByName('Terr-A chassis')),
      };
    });
  await expect.poll(async () => (await low()).pitch).toBeLessThan(-0.15);
  await page.waitForTimeout(350);
  expect(await low()).toMatchObject({ visible: true });
  expect((await low()).clearance).toBeGreaterThan(0.09);
  await page.screenshot({ path: info.outputPath('low.png') });
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => {
    const s = (window as any).scene;
    s.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = -Math.PI / 4;
  });
  await page.waitForTimeout(700);
  const gameplay = await low();
  expect(gameplay.visible).toBe(true);
  expect(gameplay.clearance).toBeGreaterThan(0.09);
  expect(gameplay.distance).toBeGreaterThan(2);
  await page.screenshot({ path: info.outputPath('gameplay-low.png') });
  expect(errors).toEqual([]);
});

// Project an interior point of the moving shell independently of the picker.
const point = (page: Page, id: string, side = 0) =>
  page.evaluate(
    ({ id, side }) => {
      const scene = (window as any).scene,
        m = scene.getMeshByName('Terr-A chassis');
      const v = m.getPositionData(true),
        bind = m.getVerticesData('position');
      const sum = m.position.clone().setAll(0),
        tmp = sum.clone();
      let count = 0;
      m.metadata.parts.forEach((part: string, i: number) => {
        if (part !== id || (side && Math.sign(bind[i * 3]) !== side)) return;
        sum.addInPlace(tmp.set(v[i * 3], v[i * 3 + 1], v[i * 3 + 2]));
        count++;
      });
      const viewport = scene.activeCamera.viewport.toGlobal(innerWidth, innerHeight);
      const { x, y } = sum.constructor.Project(
        sum.scale(1 / count),
        m.getWorldMatrix(),
        scene.getTransformMatrix(),
        viewport
      );
      return { x, y };
    },
    { id, side }
  );

test.describe('touch workshop', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('orbit and steer beside the panel in portrait and landscape', async ({
    page,
    context,
  }, info) => {
    await page.goto('/');
    await page.locator('.play .button').first().tap();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await page.getByRole('button', { name: 'Terr-A', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Robot workshop' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    const panel = page.getByRole('dialog');
    await expect(panel).toHaveAttribute('aria-modal', 'false');
    await page.waitForFunction(() => (window as any).scene.activeCamera.rotation.y > 2.5);
    const { x, y } = await point(page, 'head');
    await page.touchscreen.tap(x, y);
    const head = panel.locator('[data-part=head]');
    await expect(head).toHaveAttribute('open', '');
    const fit = head.locator('[data-fit=Lamp]');
    await fit.tap();
    await expect(fit).toHaveAttribute('aria-pressed', 'true');
    await panel.locator('.machine-content').evaluate((e) => e.scrollTo(0, 0));
    const cdp = await context.newCDPSession(page);
    const state = () =>
      page.evaluate(() => ({
        yaw: (window as any).scene.activeCamera?.rotation.y ?? 0,
        front: (window as any).__GAME_DEBUG__.getInputState().front,
      }));
    for (const [width, height] of [
      [390, 844],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height });
      await expect(page.getByRole('button', { name: 'Close machine console' })).toBeInViewport();
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      const stick = await page.getByLabel('Movement joystick').boundingBox();
      if (!stick) throw Error('Missing joystick');
      const left = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2, id: 1 };
      const right = { x: width * 0.65, y: height * 0.53, id: 2 };
      const before = await state();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [left] });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [left, right],
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          { ...left, y: left.y - 35 },
          { ...right, x: right.x + 75 },
        ],
      });
      await expect.poll(async () => (await state()).front).toBe(true);
      await expect.poll(async () => (await state()).yaw).toBeGreaterThan(before.yaw + 0.4);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(async () => (await state()).front).toBe(false);
      await expect(panel).toBeVisible();
      await page.screenshot({ path: info.outputPath('touch-' + width + '.png') });
    }
    await panel.getByRole('button', { name: /Favorites/ }).tap();
    await page.getByLabel('Design name').fill('Explorer');
    await panel.getByRole('button', { name: 'Save favorite' }).tap();
    await expect(panel.getByRole('button', { name: 'Load Explorer' })).toBeInViewport();
    await page.screenshot({ path: info.outputPath('favorites-touch.png') });
    await panel.getByRole('button', { name: 'Load Explorer' }).tap();
    await expect(panel.getByRole('status')).toContainText('Loaded Explorer');
    await page.getByRole('button', { name: 'Close machine console' }).tap();
    await expect(panel).toHaveCount(0);
  });
});

test('quick favorites keep weathering and recover achievement parts when unlocked again', async ({
  page,
}) => {
  const earned = { xp: 40, green: true, dug: true, landed: true };
  await page.addInitScript((colony) => {
    if (!localStorage.getItem('terraform-colony-v1'))
      localStorage.setItem('terraform-colony-v1', JSON.stringify(colony));
  }, earned);
  await openWorkshop(page);
  await page.locator('#terr-a-width').fill('120');
  await page.locator('#terr-a-paint').fill('#de573a');
  const quick = page.getByRole('button', { name: 'Favorite', exact: true });
  await quick.click();
  const shoulders = page.locator('#terr-a-shoulders');
  const visor = page.locator('#terr-a-visor');
  const core = page.locator('#terr-a-core');
  const dust = page.locator('#terr-a-dust');
  const wear = page.locator('#terr-a-wear');
  await expand(page, 'shoulder');
  await shoulders.selectOption('Bastion');
  await expand(page, 'head');
  await visor.selectOption('Eclipse');
  await expand(page, 'chest');
  await core.selectOption('Orbital');
  await expand(page, 'surface');
  await dust.fill('65');
  await wear.fill('24');
  const texture = page.locator('#terr-a-finish');
  const tile = () =>
    page.evaluate(() => {
      const normal = (window as any).scene.getMeshByName('Terr-A chassis').material.bumpTexture;
      return normal?.isReady() ? normal.name : '';
    });
  for (const finish of ['Chevron', 'Honeycomb']) {
    await texture.selectOption(finish);
    await expect.poll(tile).toBe('Terr-A ' + finish + ' normal');
  }
  await quick.click();
  await expect(page.getByRole('dialog').getByRole('status')).toContainText(
    'Saved Terr-A Vermilion 2'
  );
  const load = page.getByRole('button', { name: 'Load Terr-A Vermilion 2' });
  const weathered = () =>
    page.evaluate(() => {
      const mesh = (window as any).scene.getMeshByName('Terr-A chassis');
      return (
        mesh.material.detailMap.texture?.isReady() &&
        mesh.material.pluginManager.getPlugin('FoundryFinish').dust === 0.65 &&
        mesh.useVertexColors &&
        mesh.getVerticesData('color')?.length === 4 * mesh.getTotalVertices()
      );
    });
  await openWorkshop(page);
  await expect(visor).toHaveValue('Eclipse');
  await expect(core).toHaveValue('Orbital');
  await expect(dust).toHaveValue('65');
  await expect.poll(weathered).toBe(true);
  await page.getByRole('button', { name: 'Load Terr-A Vermilion', exact: true }).click();
  await expect(core).toHaveValue('Standard');
  await expect.poll(weathered).toBe(false);
  const setUnlocks = (fields: typeof earned) => page.evaluate(async (fields) => {
    const colony = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get('colony');
    if (!(await colony.edit((d: any) => { Object.assign(d, fields); }))) throw Error(colony.message);
  }, fields);
  await setUnlocks({ xp: 0, green: false, dug: false, landed: false });
  await openWorkshop(page);
  await expect(texture.locator('option[value=Honeycomb]')).toBeDisabled();
  await expect(core.locator('option:disabled')).toHaveCount(3);
  await expect(shoulders.locator('option[value=Bastion]')).toBeDisabled();
  await expect(visor.locator('option[value=Eclipse]')).toBeDisabled();
  await load.click();
  await expect(texture).toHaveValue('Satin');
  await expect(core).toHaveValue('Standard');
  await expect(shoulders).toHaveValue('Round');
  await expect(visor).toHaveValue('Classic');
  await expect(wear).toHaveValue('24');
  await expect(dust).toHaveValue('65');
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('Locked modules');
  await expect.poll(tile).toBe('Terr-A Satin normal');
  await setUnlocks(earned);
  await openWorkshop(page);
  await load.click();
  await expect.poll(tile).toBe('Terr-A Honeycomb normal');
  await expect(shoulders).toHaveValue('Bastion');
  await expect(visor).toHaveValue('Eclipse');
  await expect(core).toHaveValue('Orbital');
  await expect.poll(weathered).toBe(true);
  await expand(page, 'surface');
  await page.getByRole('button', { name: 'Reset Mars dust to 0%' }).click();
  await expect(dust).toHaveValue('0');
  await page.getByRole('button', { name: /Undo/ }).click();
  await expect(dust).toHaveValue('65');
});

test('a tight shoulder view keeps all six skinned layers visible with the feet off screen', async ({
  page,
}, info) => {
  await openWorkshop(page);
  await page.locator('#terr-a-width').fill('120');
  await page.locator('#terr-a-paint').fill('#de573a');
  await page.evaluate(() => {
    const scene = (window as any).scene;
    const root = scene.meshes.find((m: any) => m.name.startsWith('characterRoot_'));
    scene.onBeforeRenderObservable.add(() => {
      const camera = scene.activeCamera;
      const target = root.position.clone();
      target.y += 1.32;
      target.x += 0.24;
      camera.position.copyFrom(target);
      camera.position.x += 1.16;
      camera.position.z += 1.66;
      camera.position.y += 0.34;
      camera.setTarget(target);
      camera.fov = 0.27;
    });
  });
  const count = () =>
    page.evaluate(() => {
      const s = (window as any).scene;
      const active = s.getActiveMeshes();
      return active.data
        .slice(0, active.length)
        .filter(
          (m: any) => m.name.startsWith('Terr-A ') && m.skeleton && s.activeCamera.isInFrustum(m)
        ).length;
    });
  await page.waitForTimeout(300);
  await expect.poll(count, { timeout: 3000 }).toBe(6);
  await page.getByRole('slider', { name: 'Chest width' }).press('End');
  await page.waitForTimeout(300);
  await expect.poll(count, { timeout: 3000 }).toBe(6);
  await page.screenshot({ path: info.outputPath('shoulder.png') });
});

test('loading a favorite switches the active bonus without stacking modules', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'terraform-colony-v1',
      JSON.stringify({
        dug: true,
        landed: true,
        green: true,
        upgrades: ['prospecting', 'mining', 'logistics'],
      })
    )
  );
  await openWorkshop(page);
  const core = page.locator('#terr-a-core');
  const effect = page.locator('.workshop .module-effect');
  await core.selectOption('Seismic');
  await expect(effect).toContainText('12 kJ');
  await expect(effect).toContainText('29 total');
  await page.getByRole('button', { name: 'Favorite', exact: true }).click();
  await core.selectOption('Orbital');
  await expect(effect).toContainText('34 s');
  await core.selectOption('Nursery');
  await expect(effect).toContainText('48 s');
  await page.getByRole('button', { name: 'Load Terr-A Ochre red', exact: true }).click();
  await expect(effect).toContainText('12 kJ');
  await page.getByRole('button', { name: 'Colony', exact: true }).click();
  await expect(page.getByText(/Equipped · Seismic/)).toContainText(
    '2 L/min per bed · 40 s per flight'
  );
});

test('tap the skinned model, drag onto either shoulder, repaint and undo without losing the fitting', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 });
  await openWorkshop(page);
  const area = (id: string) => page.locator('details.area[data-part="' + id + '"]');
  const frame = () =>
    page.evaluate(() => (window as any).scene.getMeshByName('Terr-A chassis').metadata.frame);
  const click = async (id: string, side = 0) => {
    const { x, y } = await point(page, id, side);
    await page.mouse.click(x, y);
    await expect(area(id)).toHaveAttribute('open', '');
  };
  await click('head');
  const lamp = area('head').locator('[data-fit=Lamp]');
  await lamp.scrollIntoViewIfNeeded();
  const box = await lamp.boundingBox();
  if (!box) throw Error('Missing fittings');
  await page.mouse.move(box.x + 12, box.y + 10);
  await page.mouse.down();
  const target = await point(page, 'shoulder', 1);
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await page.mouse.up();
  await expect(area('shoulder')).toHaveAttribute('open', '');
  await expect.poll(frame).toMatchObject({ shoulderMount: 'Lamp', headMount: 'None' });
  await page.locator('#terr-a-shoulderScale').fill('133');
  await page.locator('#terr-a-shoulderColor').fill('#ff0000');
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const m = (window as any).scene.getMeshByName('Terr-A chassis');
        const color = m.getVerticesData('color'),
          pos = m.getVerticesData('position');
        const sides = new Set();
        m.metadata.parts.forEach((p: string, i: number) => {
          if (p === 'shoulder' && color[4 * i] === 1 && color[4 * i + 1] === 0)
            sides.add(Math.sign(pos[3 * i]));
        });
        return sides.size;
      })
    )
    .toBe(2);
  await area('shoulder').getByText('Use palette').click();
  await expect.poll(frame).toMatchObject({ shoulderColor: '' });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(frame).toMatchObject({ shoulderColor: '#ff0000', shoulderScale: 133 });
  await click('head');
  await click('shoulder', -1);
  await page.getByRole('button', { name: 'Favorite', exact: true }).click();
  await area('shoulder').locator('[data-fit=None]').click();
  await expect.poll(frame).toMatchObject({ shoulderMount: 'None' });
  await openWorkshop(page);
  await page.getByRole('button', { name: 'Load Terr-A Ochre red' }).click();
  await expect
    .poll(frame)
    .toMatchObject({ shoulderColor: '#ff0000', shoulderScale: 133, shoulderMount: 'Lamp' });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => Math.abs((window as any).scene.activeCamera.rotation.y)))
    .toBeLessThan(0.06);
  await click('back');
});
