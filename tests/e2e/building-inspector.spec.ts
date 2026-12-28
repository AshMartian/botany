import { test, expect } from '@playwright/test';
// Explicitly funded UI fixture. This checks the common controls and payment APIs,
// not fresh-save progression, device performance, or rover movement.
for (const screen of [
  { name: 'desktop', width: 1280, height: 820, touch: false },
  { name: 'phone', width: 344, height: 740, touch: true },
  { name: 'compact', width: 320, height: 640, touch: true },
  { name: 'landscape', width: 844, height: 390, touch: true },
])
  test(`shared building inspector keeps drafts, material actions and right-side tabs usable on ${screen.name}`, async ({
    browser,
  }, info) => {
    test.setTimeout(150000);
    const context = await browser.newContext({
      viewport: { width: screen.width, height: screen.height },
      hasTouch: screen.touch,
      isMobile: screen.touch,
    });
    const page = await context.newPage(),
      errors: string[] = [];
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
        mp = '/src/stores/machineStore.ts',
        pp = '/src/stores/productionStore.ts',
        ip = '/src/stores/inventoryStore.ts',
        rp = '/src/models/machines/Production.ts';
      const b = (await import(bp)).useBuildingStore(),
        m = (await import(mp)).useMachineStore(),
        p = (await import(pp)).useProductionStore(),
        pack = (await import(ip)).useInventoryStore();
      const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
      await b.saveIrrigation([id]);
      await p.load();
      await p.transact(({ production }: any) => {
        production.units[id] = {
          stock: { iron_ore: 2 },
          recipeId: 'refine_iron_ore',
          batches: 0,
          progress: 0,
        };
        return '';
      });
      await pack.addItem(pack.currentPlayerId, (await import(rp)).productionItem('iron', 2));
      m.openMachine(id, 'replicator_01');
      return id;
    });
    let inspector = page.getByTestId('building-inspector');
    await expect(inspector).toHaveCount(1);
    await expect(inspector.getByRole('tab', { name: 'Operate', exact: true })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('7');
    await inspector.getByRole('tab', { name: 'Inventory', exact: true }).click();
    await inspector.getByRole('spinbutton', { name: 'Quantity', exact: true }).fill('5');
    await inspector
      .getByRole('button', { name: 'Manage in 3D', exact: true })
      .isVisible()
      .then(async (visible) => {
        if (!visible) await inspector.getByRole('tab', { name: 'Operate', exact: true }).click();
      });
    await inspector.getByRole('button', { name: 'Manage in 3D', exact: true }).click();
    const world = page.getByTestId('world-build-view');
    await expect(world).toHaveAttribute('data-camera', 'drone');
    inspector = world.getByTestId('building-inspector');
    await expect(inspector).toHaveCount(1);
    await expect(page.getByTestId('machine-building-inspector')).toHaveCount(0);
    await expect(inspector.getByRole('spinbutton', { name: 'Batches', exact: true })).toHaveValue(
      '7'
    );
    await inspector.getByRole('tab', { name: 'Inventory', exact: true }).click();
    await expect(inspector.getByRole('spinbutton', { name: 'Quantity', exact: true })).toHaveValue(
      '5'
    );
    await inspector.getByRole('tab', { name: 'Operate', exact: true }).click();
    await inspector.getByRole('button', { name: 'Expand building inspector', exact: true }).click();
    await expect(inspector.getByRole('spinbutton', { name: 'Batches', exact: true })).toHaveValue(
      '7'
    );
    await inspector.getByRole('button', { name: 'Craft', exact: true }).click();
    const recipe = inspector.getByRole('combobox', { name: 'Craft recipe', exact: true });
    await recipe.click();
    await page.locator('[role=option][data-value="craft_wire"]').click();
    await inspector.getByRole('button', { name: 'Craft to pack', exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const q = '/src/stores/inventoryStore.ts';
          return (await import(q)).useInventoryStore().getItemById('wire')?.quantity ?? 0;
        })
      )
      .toBe(3);
    const measurements: any[] = [];
    for (const name of ['Operate', 'Inventory', 'Connections', 'Manage']) {
      await inspector.getByRole('tab', { name, exact: true }).click();
      for (const control of await inspector
        .locator('button,input:not([type=checkbox]),summary')
        .all()) {
        if (!(await control.isVisible())) continue;
        await control.scrollIntoViewIfNeeded();
        const box = await control.boundingBox();
        if (!box) throw Error('Missing control');
        expect(
          box.height,
          `${name} ${(await control.getAttribute('aria-label')) || (await control.textContent())}`
        ).toBeGreaterThanOrEqual(43.9);
        expect(box.x).toBeGreaterThanOrEqual(-0.5);
        expect(box.x + box.width).toBeLessThanOrEqual(screen.width + 0.5);
        expect(
          await control.evaluate((el) => {
            const r = el.getBoundingClientRect(),
              hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return hit === el || (!!hit && el.contains(hit));
          })
        ).toBe(true);
        measurements.push({
          tab: name,
          text: (
            (await control.getAttribute('aria-label')) || (await control.textContent())
          )?.trim(),
          ...box,
        });
      }
      await page.screenshot({ path: info.outputPath(`${screen.name}-${name}.png`) });
    }
    expect(await inspector.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1
    );
    const bounds = await inspector.boundingBox();
    expect(bounds!.x + bounds!.width).toBeGreaterThan(screen.width - 20);
    await inspector
      .getByRole('button', { name: 'Collapse building inspector', exact: true })
      .click();
    await expect(inspector.getByRole('tab', { name: 'Manage', exact: true })).toBeHidden();
    await inspector.getByRole('button', { name: 'Show building inspector', exact: true }).click();
    await expect(inspector.getByRole('tab', { name: 'Manage', exact: true })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(errors).toEqual([]);
    await info.attach('control-bounds', {
      body: JSON.stringify({ id, screen, measurements }),
      contentType: 'application/json',
    });
    await context.close();
  });
