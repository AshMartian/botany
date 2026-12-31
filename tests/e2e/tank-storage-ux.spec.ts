import { test, expect, type Locator } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
// Seeded utility presentation fixture, separate from paid gameplay/economy evidence.
test('available liquid agrees between tank console and both world sight gauges across save reload', async ({
  page,
}, testInfo) => {
  const evidence = path.resolve('playtest-results/tank-audit');
  mkdirSync(evidence, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const id = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      cp = '/src/stores/colonyStore.ts',
      wp = '/src/models/terrain/WorldManager.ts';
    const b = (await import(bp)).useBuildingStore(),
      c = (await import(cp)).useColonyStore(),
      origin = (await import(wp)).default.getGlobalPlayerPosition();
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('water_tank_01', 8, 8),
      site = b.placedBuildings.find((s: any) => s.id === id);
    site.anchorVersion = 2;
    site.globalPosition = {
      x: site.position.x + origin.x,
      y: site.position.y,
      z: site.position.z + origin.z,
    };
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    if (!(await c.edit((d: any) => { d.stored[id] = 0; }))) throw Error(c.message);
    return id;
  });
  const measured: any[] = [],
    targets: any[] = [];
  const fit = async (control: Locator) => {
    await control.scrollIntoViewIfNeeded();
    const r = await control.evaluate((e) => {
      const b = e.getBoundingClientRect(),
        hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return {
        label: e.getAttribute('aria-label') || e.textContent?.trim(),
        left: b.left,
        right: b.right,
        top: b.top,
        bottom: b.bottom,
        height: b.height,
        vw: innerWidth,
        vh: innerHeight,
        hit: !!hit && (e === hit || e.contains(hit)),
      };
    });
    expect(r.left).toBeGreaterThanOrEqual(-1);
    expect(r.right).toBeLessThanOrEqual(r.vw + 1);
    expect(r.top).toBeGreaterThanOrEqual(-1);
    expect(r.bottom).toBeLessThanOrEqual(r.vh + 1);
    expect(r.height).toBeGreaterThanOrEqual(43.9);
    expect(r.hit).toBe(true);
    targets.push(r);
  };
  for (const litres of [0, 48, 96]) {
    await page.evaluate(
      async ({ id, litres }) => {
        const cp = '/src/stores/colonyStore.ts',
          c = (await import(cp)).useColonyStore();
        if (!(await c.edit((d: any) => { d.stored[id] = litres; }))) throw Error(c.message);
      },
      { id, litres }
    );
    await page.waitForFunction(
      ({ id, litres }) =>
        (window as any).scene.getTransformNodeByName(`placed_${id}_root_tank_display`)?.metadata
          .availableLitres === litres,
      { id, litres }
    );
    measured.push(
      await page.evaluate((id) => {
        const node = (window as any).scene.getTransformNodeByName(`placed_${id}_root_tank_display`);
        return {
          ...node.metadata,
          bars: node
            .getChildMeshes()
            .filter((m: any) => m.metadata?.tankGauge)
            .map((m: any) => ({
              side: m.metadata.side,
              fill: m.scaling.y,
              bottom: m.position.y - (1.5 * m.scaling.y) / 2,
              enabled: m.isEnabled(),
            })),
        };
      }, id)
    );
    if (testInfo.project.name === 'desktop') {
      await page.evaluate(async (id) => {
        const source = await (await fetch('/src/services/TankPresentationService.ts')).text(),
          cp = source.match(/from ["']([^"']+@babylonjs_core\.js[^"']*)["']/)?.[1];
        if (!cp) throw new Error('Cannot resolve audit camera module');
        const { UniversalCamera, Vector3 } = await import(cp),
          scene = (window as any).scene,
          root = scene.getTransformNodeByName(`placed_${id}_root`);
        let camera = scene.getCameraByName('tank-audit-camera');
        if (!camera)
          camera = new UniversalCamera('tank-audit-camera', root.position.clone(), scene);
        camera.position.copyFrom(root.position.add(new Vector3(1.7, 2.3, 6.8)));
        camera.setTarget(root.position.add(new Vector3(0, 1.6, 0)));
        camera.minZ = 0.05;
        camera.fov = 0.65;
        scene.activeCamera = camera;
      }, id);
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(evidence, `desktop-${litres}L-world.png`) });
    }
    await page.evaluate(
      (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'water_tank_01'),
      id
    );
    const gauge = page.getByRole('progressbar', { name: 'Available tank water' });
    await expect(gauge).toHaveAttribute('value', String(litres));
    await expect(gauge).toHaveAttribute('max', '96');
    await expect(page.getByTestId('utility-panel')).toContainText(
      `Available · ${litres.toFixed(2)} / 96 L`
    );
    await expect(page.getByTestId('utility-panel')).toContainText(
      `${(96 - litres).toFixed(2)} L free for refill`
    );
    for (const control of await page
      .locator(
        '.machine-content input:visible,.machine-content button:visible,.machine-content select:visible'
      )
      .all())
      await fit(control);
    expect(
      await page.locator('.machine-content').evaluate((e) => e.scrollWidth - e.clientWidth)
    ).toBeLessThanOrEqual(1);
    await gauge.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: path.join(evidence, `${testInfo.project.name}-${litres}L-menu.png`),
    });
    await page.getByTestId('machine-close-button').click();
  }
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.waitForFunction(
    (id) =>
      (window as any).scene.getTransformNodeByName(`placed_${id}_root_tank_display`)?.metadata
        .availableLitres === 96,
    id
  );
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'water_tank_01'),
    id
  );
  await expect(page.getByRole('progressbar', { name: 'Available tank water' })).toHaveAttribute(
    'value',
    '96'
  );
  await page.screenshot({ path: path.join(evidence, `${testInfo.project.name}-reload-menu.png`) });
  writeFileSync(
    path.join(evidence, `${testInfo.project.name}-measurements.json`),
    JSON.stringify(
      {
        fixture: 'seeded presentation only; not economy',
        viewport: testInfo.project.use.viewport,
        measured,
        targets,
        reloadLitres: 96,
        pageErrors: errors,
        sourceHashes: Object.fromEntries(
          [
            'src/models/machines/TankPresentation.ts',
            'src/services/TankPresentationService.ts',
            'src/views/gui/UtilityPanel.vue',
          ].map((file) => [
            file,
            createHash('sha256')
              .update(readFileSync(path.join(process.env.STORAGE_QA_ROOT || process.cwd(), file)))
              .digest('hex'),
          ])
        ),
      },
      null,
      2
    )
  );
  expect(errors).toEqual([]);
});
