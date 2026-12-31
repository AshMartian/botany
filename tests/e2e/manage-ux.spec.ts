import { test, expect } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { writeFile } from 'node:fs/promises';

for (const screen of [
  { name: 'desktop', width: 1280, height: 820, touch: false },
  { name: 'tablet', width: 1280, height: 800, touch: true },
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'landscape-phone', width: 844, height: 390, touch: true },
]) {
  test(`scene selection is isolated from the inspector on ${screen.name}`, async ({
    browser,
  }, info) => {
    test.setTimeout(300000);
    const context = await browser.newContext({
      viewport: screen,
      hasTouch: screen.touch,
      isMobile: screen.touch,
    });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const raw = Buffer.alloc(128 * 128 * 2);
    for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
    await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
      route.fulfill({ body: raw, contentType: 'application/octet-stream' })
    );
    await page.goto('/?quality=low');
    const play = page.locator('.play .button').first();
    if (screen.touch) await play.tap();
    else await play.click();
    await page.waitForFunction(() => {
      const s = (window as any).__GAME_DEBUG__?.getState();
      return s?.isPlayerSpawned && !s.isWorldLoading;
    });
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await page.keyboard.press('KeyN');
    const world = page.getByTestId('world-build-view');
    const id = await page.evaluate(async () => {
      const bUrl = '/src/stores/buildingStore.ts',
        pUrl = '/src/stores/productionStore.ts',
        mUrl = '/src/stores/machineStore.ts';
      const b = (await import(/* @vite-ignore */ bUrl)).useBuildingStore(),
        p = (await import(/* @vite-ignore */ pUrl)).useProductionStore(),
        m = (await import(/* @vite-ignore */ mUrl)).useMachineStore();
      const debug = (window as any).__GAME_DEBUG__;
      const id = debug.placeBuildingNearPlayer('replicator_01', -6, 9);
      // Keep five pins visible for pointer-release probes. The crowded
      // model and press-to-preview paths are covered by drone-overview.
      const sites = [
        id,
        debug.placeBuildingNearPlayer('solar_array_01', 5, 11),
        debug.placeBuildingNearPlayer('solar_array_01', 14, 7),
        debug.placeBuildingNearPlayer('storage_depot_01', -12, 4),
        debug.placeBuildingNearPlayer('excavator_01', 0, 18),
      ];
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, sites);
      await p.load();
      if (!(await m.toggleMachineEnabled(id, false))) throw Error('Standby setup failed');
      await p.transact(({ production }: any) => {
        production.units[id] = {
          stock: { iron: 12 },
          recipeId: 'craft_wire',
          batches: 2,
          progress: 8,
          status: 'Paused · standby or no power',
        };
        return '';
      });
      (window as any).__MANAGE_WRITES__ = [];
      for (const method of [
        'configureProcessor',
        'setRepeatRecipe',
        'setProductionGoal',
        'setStorageGoal',
      ] as const) {
        const original = p[method].bind(p);
        (p as any)[method] = (...args: any[]) => {
          (window as any).__MANAGE_WRITES__.push(method);
          return (original as any)(...args);
        };
      }
      const toggle = m.toggleMachineEnabled.bind(m);
      m.toggleMachineEnabled = (...args: Parameters<typeof toggle>) => {
        (window as any).__MANAGE_WRITES__.push('toggleMachineEnabled');
        return toggle(...args);
      };
      return id;
    });
    const pin = world.locator(`button.pin[data-pin="${id}"]`);
    await captureUi(page, info, '00-selection-entry.png');
    await expect(pin).toBeVisible();
    await expect(pin).not.toHaveClass(/muted/);
    const state = () =>
      page.evaluate(async (id) => {
        const pUrl = '/src/stores/productionStore.ts',
          mUrl = '/src/stores/machineStore.ts';
        const p = (await import(/* @vite-ignore */ pUrl)).useProductionStore(),
          m = (await import(/* @vite-ignore */ mUrl)).useMachineStore();
        return {
          unit: p.data.units[id],
          enabled: m.isMachineEnabled(id),
          writes: (window as any).__MANAGE_WRITES__,
        };
      }, id);
    const before = await state();
    const clicks = await countUiClicks(page);
    // Crowded colonies intentionally mute unrelated labels. Select the actual
    // exposed model, as a player does, without forcing a hidden pin.
    const modelPoint = () =>
      page.evaluate((id) => {
        const scene = window.scene,
          camera = scene.activeCamera;
        if (!camera) return null;
        const V = camera.position.constructor as any;
        const M = camera.getWorldMatrix().constructor as any;
        const boxes = scene.meshes
          .filter(
            (mesh) =>
              mesh.isEnabled() &&
              mesh.isVisible &&
              mesh.metadata?.buildingId === id &&
              mesh.geometry
          )
          .map((mesh) => mesh.getBoundingInfo().boundingBox)
          .sort((a, b) => b.extendSizeWorld.length() - a.extendSizeWorld.length());
        for (const box of boxes) {
          const point = V.Project(
            box.centerWorld,
            M.Identity(),
            scene.getTransformMatrix(),
            camera.viewport.toGlobal(innerWidth, innerHeight)
          );
          if (!document.elementFromPoint(point.x, point.y)?.matches('.surface')) continue;
          const hit = scene.pick(
            point.x,
            point.y,
            (mesh) =>
              mesh.isEnabled() &&
              mesh.isVisible &&
              !!(mesh.metadata?.buildingId || mesh.metadata?.siteLineId)
          );
          if (hit.pickedMesh?.metadata?.buildingId === id) return { x: point.x, y: point.y };
        }
        return null;
      }, id);
    await expect.poll(modelPoint).not.toBeNull();
    const targetPoint = await modelPoint();
    if (!targetPoint) throw Error('Missing exposed machine model');
    if (screen.touch) await page.touchscreen.tap(targetPoint.x, targetPoint.y);
    else await page.mouse.click(targetPoint.x, targetPoint.y);
    const inspector = world.getByTestId('building-inspector');
    await expect(inspector).toBeVisible();
    await expect(
      inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true })
    ).toHaveAttribute('aria-expanded', 'false');
    expect(await state()).toEqual(before);
    await captureUi(page, info, '01-selection-isolated.png');
    // A separate control activation still works normally, including dismissal.
    const recipe = inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true });
    if (screen.touch) await recipe.tap();
    else await recipe.click();
    await expect(recipe).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(recipe).toHaveAttribute('aria-expanded', 'false');
    expect(await state()).toEqual(before);
    // Exercise the label-boundary release probes in a small colony too. The
    // extra excavator belongs only to fixture setup; the inspected unit and
    // command state must remain identical while those five labels are exposed.
    await page.evaluate(async () => {
      const path = '/src/stores/buildingStore.ts';
      const buildings = (await import(/* @vite-ignore */ path)).useBuildingStore();
      buildings.placedBuildings = buildings.placedBuildings.filter(
        (site: { blueprintId: string }) => site.blueprintId !== 'excavator_01'
      );
      await buildings.saveIrrigation(
        buildings.placedBuildings.map((site: { id: string }) => site.id)
      );
    });
    const close = inspector.getByRole('button', { name: 'Close building inspector', exact: true });
    if (screen.touch) await close.tap();
    else await close.click();
    await expect(page.getByTestId('command-panel')).toHaveClass(/colony-overview/);
    await expect(world).toHaveAttribute('data-ground-width', `${screen.width}px`);
    // Keyboard activation must still inspect the real pin without a pointer-down.
    await pin.focus();
    await page.keyboard.press('Enter');
    await expect(inspector).toBeVisible();
    await expect(recipe).toHaveAttribute('aria-expanded', 'false');
    expect(await state()).toEqual(before);
    // Probe release points which become controls after selection. Only use
    // positions actually exposed to the world in the unselected layout.
    const targets = [
      recipe,
      inspector.getByRole('combobox', { name: 'Building task' }),
      inspector.getByRole('spinbutton', { name: 'Batches' }),
      inspector.getByRole('button', { name: 'Start auto goal', exact: true }),
      inspector.getByRole('button', { name: 'Add to queue', exact: true }),
    ];
    const points = [];
    for (const control of targets) {
      const box = await control.boundingBox();
      if (box)
        points.push({
          name: (await control.getAttribute('aria-label')) || (await control.textContent()),
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
        });
    }
    if (screen.touch) await close.tap();
    else await close.click();
    const probes = [];
    for (const point of points) {
      const style = await page.addStyleTag({
        content: `.world button.pin[data-pin="${id}"] { left: ${point.x}px !important; top: ${point.y}px !important; }`,
      });
      const exposed = await page.evaluate(
        ({ id, point }) =>
          document
            .elementFromPoint(point.x, point.y)
            ?.closest('[data-pin]')
            ?.getAttribute('data-pin') === id,
        { id, point }
      );
      if (exposed) {
        if (screen.touch) await pin.tap();
        else await pin.click();
        await expect(inspector).toBeVisible();
        await expect(recipe).toHaveAttribute('aria-expanded', 'false');
        await expect(inspector.getByRole('combobox', { name: 'Building task' })).toHaveAttribute(
          'aria-expanded',
          'false'
        );
        expect(await state()).toEqual(before);
        if (screen.touch) await close.tap();
        else await close.click();
      }
      probes.push({ ...point, exercised: exposed });
      await style.evaluate((node) => {
        node.parentNode?.removeChild(node);
      });
    }
    if (screen.touch) {
      const box = await pin.boundingBox();
      if (!box) throw Error('Missing touch pin');
      const cdp = await context.newCDPSession(page);
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      await expect(inspector).toHaveCount(0);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: point.x + 35, y: point.y + 10 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(inspector).toHaveCount(0);
      expect(await state()).toEqual(before);
      await cdp.detach();
    }
    await writeFile(info.outputPath('release-point-probes.json'), JSON.stringify(probes, null, 2));
    await writeFile(
      info.outputPath('selection-actions.json'),
      JSON.stringify(
        {
          screen,
          before,
          crowdedModelTarget: targetPoint,
          probeColonySites: 5,
          after: await state(),
          trustedActivations: await clicks.count(),
          keys: ['Escape', 'Enter'],
          errors,
        },
        null,
        2
      )
    );
    await clicks.stop();
    expect(errors).toEqual([]);
    await context.close();
  });
}
