import { test, expect } from '@playwright/test';
import { GamepadDriver } from '../../scripts/qa/gamepad-driver.mjs';
import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { captureUi } from './helpers/uiAudit';

for (const width of [1280, 390]) {
  test(`A opens and closes a paid connection while RT selects at ${width}px`, async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await seedLegacyTerrainLocation(page);
    const pad = new GamepadDriver(page, () => {}, width === 390 ? 'playstation' : 'xbox');
    await pad.install();
    await page.goto('/?quality=low');
    await pad.activate(page.locator('.play .button').first());
    await page.waitForFunction(
      () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
      null,
      { timeout: 90_000 }
    );
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await page.waitForFunction(() => !document.querySelector('.arrival'));
    // Declared endpoint, stock and saved-binding fixture. The wire is paid
    // through the real controller UI; this is not a fresh-save economy claim.
    await page.evaluate(async () => {
      const w = window as any;
      const bp = '/src/stores/buildingStore.ts',
        pp = '/src/stores/productionStore.ts',
        ip = '/src/stores/inventoryStore.ts',
        controls = '/src/stores/machineControlsStore.ts',
        seed = '/scripts/qa/seed-sites.ts';
      const b = (await import(bp)).useBuildingStore(),
        p = (await import(pp)).useProductionStore(),
        inv = (await import(ip)).useInventoryStore();
      const supply = w.__GAME_DEBUG__.placeBuildingNearPlayer('solar_array_01', -7, 4),
        receiver = w.__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 7, 4);
      await (await import(seed)).seedSites(b, [supply, receiver]);
      await p.load();
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('wire', 12));
      await (await import(controls)).useMachineControlsStore().assign('pad', 'F', 'A');
      w.connectionPadFixture = { b, p, inv, supply, receiver };
    });
    await pad.tap(12);
    const ui = page.getByTestId('world-build-view');
    await pad.activate(ui.getByRole('button', { name: /^Site tools/ }));
    await pad.activate(
      ui
        .getByRole('menu', { name: 'Site tools', exact: true })
        .getByRole('menuitem', { name: 'Wire', exact: true })
    );
    const endpoints = await page.evaluate(() => {
      const f = (window as any).connectionPadFixture;
      return {
        supply: f.supply,
        receiver: f.receiver,
        wire: f.inv.items
          .filter((i: any) => i.id === 'wire')
          .reduce((n: number, i: any) => n + i.quantity, 0),
      };
    });
    await pad.choose(
      ui.getByRole('combobox', { name: 'Line source', exact: true }),
      endpoints.supply
    );
    await pad.choose(
      ui.getByRole('combobox', { name: 'Line destination', exact: true }),
      endpoints.receiver
    );
    await pad.activate(ui.getByTestId('world-connect'));
    await page.waitForFunction(() => {
      const f = (window as any).connectionPadFixture;
      return f.p.data.lines?.some(
        (l: any) => l.kind === 'wire' && l.from === f.supply && l.to === f.receiver
      );
    });
    const paid = await page.evaluate(() => {
      const f = (window as any).connectionPadFixture;
      const line = f.p.data.lines.find((l: any) => l.from === f.supply && l.to === f.receiver);
      f.lineId = line.id;
      return {
        sections: line.sections,
        wire: f.inv.items
          .filter((i: any) => i.id === 'wire')
          .reduce((n: number, i: any) => n + i.quantity, 0),
      };
    });
    expect(paid.sections).toBeGreaterThan(0);
    expect(paid.wire).toBe(endpoints.wire - paid.sections);
    await pad.activate(ui.getByRole('button', { name: 'Done', exact: true }));
    // Declared first-person aim assistance targets the installed span. Inputs
    // that open, operate and close its editor remain controller samples only.
    await page.evaluate(async () => {
      const camera = '/src/stores/playerCameraStore.ts';
      await (await import(camera)).usePlayerCameraStore().setMode('first-person');
    });
    await page.waitForFunction(
      () => {
        const w = window as any,
          f = w.connectionPadFixture,
          c = w.scene.activeCamera;
        const a = f.b.placedBuildings.find((s: any) => s.id === f.supply).position,
          b = f.b.placedBuildings.find((s: any) => s.id === f.receiver).position;
        const x = (a.x + b.x) / 2,
          z = (a.z + b.z) / 2,
          y = w.terrainManager.sampleHeightAtEngine(x, z).y + 0.09;
        const d = c.position.scale(-1).addInPlaceFromFloats(x, y, z);
        const yaw = Math.atan2(d.x, d.z),
          pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z));
        const spans = w.scene.meshes.filter((m: any) => m.metadata?.siteLineId === f.lineId);
        if (
          spans.some((m: any) => c.getForwardRay(24).intersectsMesh(m).hit) &&
          Math.abs(yaw - c.rotation.y) + Math.abs(pitch - c.rotation.x) < 0.01
        )
          return true;
        w.scene.meshes.find((m: any) => m.name.startsWith('playerFoot_')).rotation.y = yaw;
        w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = pitch;
        return false;
      },
      null,
      { timeout: 20_000 }
    );
    await expect(page.getByTestId('line-endpoints')).toBeVisible();
    await captureUi(page, info, `connection-a-opener-${width}.png`);
    const beforeOpen = pad.actions;
    await pad.tap(0);
    await expect(ui).toBeVisible();
    expect(
      await page.evaluate(async () => {
        const p = '/src/stores/machineStore.ts';
        return (await import(p)).useMachineStore().isOpen;
      })
    ).toBe(false);
    const zoom = ui.getByRole('button', { name: 'Zoom out', exact: true });
    await pad.focus(zoom);
    await expect(page.locator('.focused-action-binding .input-binding-hint')).toHaveAttribute(
      'data-button',
      'RT'
    );
    await zoom.evaluate((button) => {
      (window as any).__connectionConfirmCount = 0;
      button.addEventListener('click', () => (window as any).__connectionConfirmCount++);
    });
    await captureUi(page, info, `connection-alternate-select-${width}.png`);
    const transform = await page.evaluate(
      () =>
        Array.from(
          (window as any).scene.activeCamera.getTransformationMatrix().asArray()
        ) as number[]
    );
    await pad.tap(7);
    expect(await page.evaluate(() => (window as any).__connectionConfirmCount)).toBe(1);
    await expect
      .poll(() =>
        page.evaluate((before) => {
          const after = (window as any).scene.activeCamera.getTransformationMatrix().asArray();
          return before.some((value, i) => Math.abs(value - after[i]) > 1e-7);
        }, transform)
      )
      .toBe(true);
    await expect(ui).toBeVisible();
    // A covering Craft dialog owns dismissal; its inert drone Done must never
    // activate underneath it. The next A then closes the reachable world UI.
    await pad.focus(ui.getByRole('button', { name: /^Site tools/ }));
    await pad.tap(7);
    await pad.focus(
      page
        .getByRole('menu', { name: 'Site tools', exact: true })
        .getByRole('menuitem', { name: 'Craft', exact: true })
    );
    await pad.tap(7);
    const catalog = page.getByTestId('build-menu-overlay');
    await expect(catalog).toBeVisible();
    await expect(ui).toHaveAttribute('inert', '');
    await pad.tap(0);
    await expect(catalog).toBeHidden();
    await expect(ui).toBeVisible();
    await expect(ui).not.toHaveAttribute('inert');
    await captureUi(page, info, `connection-catalog-return-${width}.png`);
    await page.evaluate(async () => {
      const pp = '/src/stores/playerStore.ts',
        player = (await import(pp)).usePlayerStore();
      const audit = ((window as any).__connectionCloseAudit = {
        running: true,
        jump: false,
        escapes: 0,
        done: 0,
      });
      document.querySelector('[data-gamepad-close]')!.addEventListener('click', () => audit.done++);
      window.addEventListener(
        'keydown',
        (event) => {
          if (event.code === 'Escape') audit.escapes++;
        },
        true
      );
      const observe = () => {
        audit.jump ||= !!player.selfPlayer?.move.jump;
        if (audit.running) requestAnimationFrame(observe);
      };
      requestAnimationFrame(observe);
    });
    await pad.button(0, true);
    try {
      await pad.frames();
      await pad.frames();
    } finally {
      await pad.button(0, false);
      await pad.frames();
    }
    await expect(ui).toBeHidden();
    const audit = await page.evaluate(() => {
      const a = (window as any).__connectionCloseAudit;
      a.running = false;
      return { jump: a.jump, escapes: a.escapes, done: a.done };
    });
    expect(audit).toEqual({ jump: false, escapes: 0, done: 1 });
    expect(await pad.physicalInputs()).toEqual([]);
    expect(errors).toEqual([]);
    await info.attach('controller-connection-actions.json', {
      body: JSON.stringify({
        paid,
        openSelectNavigationPresses: pad.actions - beforeOpen,
        closingPress: 'A held for four frames',
        confirmActivations: 1,
        audit,
      }),
      contentType: 'application/json',
    });
  });
}
