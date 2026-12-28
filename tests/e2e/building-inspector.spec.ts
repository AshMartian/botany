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
    test.setTimeout(240000);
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
    const cameraBefore = await page.evaluate(() =>
      (window as any).scene.activeCamera.position.asArray()
    );
    await inspector.getByRole('tab', { name: 'Operate', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(inspector.getByRole('tab', { name: 'Inventory', exact: true })).toBeFocused();
    expect(
      await page.evaluate(() => (window as any).scene.activeCamera.position.asArray())
    ).toEqual(cameraBefore);
    await inspector.getByRole('tab', { name: 'Operate', exact: true }).click();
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
    console.log(screen.name + ': paid craft complete; auditing tabs');
    const measurements: any[] = [];
    for (const name of ['Operate', 'Inventory', 'Connections', 'Manage']) {
      await inspector.getByRole('tab', { name, exact: true }).click();
      if (name === 'Manage')
        await inspector.locator('summary').filter({ hasText: 'Recover and dismantle' }).click();
      const checked = await inspector.evaluate(async (root) => {
        const result = [];
        for (const el of root.querySelectorAll<HTMLElement>(
          'button,input:not([type=checkbox]),summary'
        )) {
          if (!el.getClientRects().length) continue;
          if (
            [...root.querySelectorAll('details:not([open])')].some(
              (d) => d.contains(el) && !d.querySelector(':scope > summary')?.contains(el)
            )
          )
            continue;
          el.scrollIntoView({ block: 'nearest', inline: 'nearest' });

          const r = el.getBoundingClientRect(),
            hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          result.push({
            text: (el.getAttribute('aria-label') || el.textContent || '').trim(),
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            hit: hit === el || (!!hit && el.contains(hit)),
          });
        }
        return result;
      });
      for (const control of checked) {
        expect(control.height, name + ': ' + control.text).toBeGreaterThanOrEqual(43.9);
        expect(control.x, name + ': ' + control.text).toBeGreaterThanOrEqual(-0.5);
        expect(control.x + control.width, name + ': ' + control.text).toBeLessThanOrEqual(
          screen.width + 0.5
        );
        expect(control.hit, name + ': ' + control.text).toBe(true);
      }
      measurements.push({ tab: name, controls: checked });
      await page.screenshot({ path: info.outputPath(`${screen.name}-${name}.png`) });
    }
    await inspector.getByRole('tab', { name: 'Operate', exact: true }).click();
    await world.getByTestId('open-structure-plan').click();
    await expect(world.getByTestId('structure-plan')).toBeVisible();
    inspector = world.getByTestId('building-inspector');
    await expect(inspector).toHaveCount(1);
    await inspector
      .getByRole('button', { name: 'Collapse building inspector', exact: true })
      .click();
    await page.locator('[data-spatial-point="cargo"]').click();
    await expect(inspector.getByRole('tab', { name: 'Inventory', exact: true })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(
      await inspector.locator('.inspector-content').evaluate((el) => el.clientHeight)
    ).toBeGreaterThan(80);
    await expect(inspector.getByRole('spinbutton', { name: 'Quantity', exact: true })).toHaveValue(
      '5'
    );
    await page.screenshot({ path: info.outputPath(`${screen.name}-spatial-inventory.png`) });
    const expand = inspector.getByRole('button', {
      name: 'Expand building inspector',
      exact: true,
    });
    if (await expand.isVisible()) await expand.click();
    else
      await inspector
        .getByRole('button', { name: 'Shrink building inspector', exact: true })
        .click();
    // Expanding returns to the same inspector; shrinking remains in the feature view.
    if (await world.getByTestId('structure-plan').isVisible()) {
      await inspector
        .getByRole('button', { name: 'Expand building inspector', exact: true })
        .click();
    }
    await expect(world.getByTestId('structure-plan')).toBeHidden();
    await inspector.getByRole('tab', { name: 'Manage', exact: true }).click();
    expect(await inspector.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1
    );
    const bounds = await inspector.boundingBox();
    if (!bounds) throw Error('Missing inspector bounds');
    expect(bounds.x + bounds.width).toBeGreaterThan(screen.width - 20);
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

test.describe('native touch audit', () => {
  test.use({ viewport: { width: 344, height: 740 }, hasTouch: true, isMobile: false });
  test('taps crafting and verifies whole targets after responsive resizing', async ({
    page,
  }, info) => {
    test.setTimeout(240000);
    await page.goto('/?quality=low');
    await page.locator('.play .button').first().tap();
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
        p = (await import(pp)).useProductionStore(),
        pack = (await import(ip)).useInventoryStore();
      const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
      await b.saveIrrigation([id]);
      await p.load();
      await pack.addItem(pack.currentPlayerId, (await import(rp)).productionItem('iron', 2));
      (window as any).__inspectorFingerEvents = 0;
      document.addEventListener(
        'pointerdown',
        (e) => {
          if (e.isTrusted && e.pointerType === 'touch') (window as any).__inspectorFingerEvents++;
        },
        true
      );
      (await import(mp)).useMachineStore().openMachine(id, 'replicator_01');
      return id;
    });
    let inspector = page.getByTestId('building-inspector');
    await inspector.getByRole('button', { name: 'Craft', exact: true }).tap();
    await inspector.getByRole('button', { name: 'Craft to pack', exact: true }).tap();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const ip = '/src/stores/inventoryStore.ts';
          return (await import(ip)).useInventoryStore().getItemById('wire')?.quantity ?? 0;
        })
      )
      .toBe(3);
    await inspector.getByRole('button', { name: 'Manage in 3D', exact: true }).tap();
    const world = page.getByTestId('world-build-view');
    await expect(world).toHaveAttribute('data-camera', 'drone');
    inspector = world.getByTestId('building-inspector');
    const metrics = [];
    for (const profile of [
      { width: 1280, height: 820 },
      { width: 344, height: 740 },
      { width: 320, height: 640 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(profile);
      for (const tab of ['Operate', 'Inventory', 'Connections', 'Manage']) {
        await inspector.getByRole('tab', { name: tab, exact: true }).tap();
        if (tab === 'Manage') {
          const disclosure = inspector
            .locator('details')
            .filter({ has: page.locator('summary').filter({ hasText: 'Recover and dismantle' }) });
          if (!(await disclosure.evaluate((el) => (el as HTMLDetailsElement).open)))
            await disclosure.locator('summary').tap();
        }
        for (const label of await inspector.getByRole('tab').locator('span').all()) {
          const dimensions = await label.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return {
              lines: range.getClientRects().length,
              width: el.getBoundingClientRect().width,
              available: el.parentElement!.clientWidth,
            };
          });
          expect(dimensions.lines, 'primary tab label stays on one line').toBe(1);
          expect(dimensions.width).toBeLessThanOrEqual(dimensions.available);
        }
        const rows = await inspector.evaluate((root) => {
          const data = [];
          for (const el of root.querySelectorAll<HTMLElement>(
            'button,input:not([type=checkbox]),summary'
          )) {
            if (
              !el.getClientRects().length ||
              [...root.querySelectorAll('details:not([open])')].some(
                (d) => d.contains(el) && !d.querySelector(':scope>summary')?.contains(el)
              )
            )
              continue;
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const r = el.getBoundingClientRect(),
              hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            data.push({
              text: (el.getAttribute('aria-label') || el.textContent || '').trim(),
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              hit: hit === el || (!!hit && el.contains(hit)),
              unoccluded: [0.1, 0.5, 0.9].every((x) =>
                [0.1, 0.5, 0.9].every((y) => {
                  const h = document.elementFromPoint(r.x + r.width * x, r.y + r.height * y);
                  return h === el || (!!h && el.contains(h));
                })
              ),
            });
          }
          return data;
        });
        for (const row of rows) {
          const label = JSON.stringify(profile) + ' ' + tab + ' ' + row.text;
          expect(row.width, label).toBeGreaterThanOrEqual(43.9);
          expect(row.height, label).toBeGreaterThanOrEqual(43.9);
          expect(row.x, label).toBeGreaterThanOrEqual(-0.5);
          expect(row.y, label).toBeGreaterThanOrEqual(-0.5);
          expect(row.x + row.width, label).toBeLessThanOrEqual(profile.width + 0.5);
          expect(row.y + row.height, label).toBeLessThanOrEqual(profile.height + 0.5);
          expect(row.hit, label).toBe(true);
          expect(row.unoccluded, label).toBe(true);
        }
        metrics.push({ profile, tab, rows });
      }
      const tools = await world.locator('.world-toolbar').evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>('button')]
          .filter(
            (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
          )
          .map((el) => {
            const r = el.getBoundingClientRect();
            return {
              text: (el.getAttribute('aria-label') || el.textContent || '').trim(),
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              hit: [0.1, 0.5, 0.9].every((x) =>
                [0.1, 0.5, 0.9].every((y) => {
                  const h = document.elementFromPoint(r.x + r.width * x, r.y + r.height * y);
                  return h === el || (!!h && el.contains(h));
                })
              ),
            };
          })
      );
      expect(tools).toHaveLength(10);
      for (const row of tools) {
        const label = JSON.stringify(profile) + ' world toolbar ' + row.text;
        expect(row.width, label).toBeGreaterThanOrEqual(43.9);
        expect(row.height, label).toBeGreaterThanOrEqual(43.9);
        expect(row.x, label).toBeGreaterThanOrEqual(-0.5);
        expect(row.y, label).toBeGreaterThanOrEqual(-0.5);
        expect(row.x + row.width, label).toBeLessThanOrEqual(profile.width + 0.5);
        expect(row.y + row.height, label).toBeLessThanOrEqual(profile.height + 0.5);
        expect(row.hit, label).toBe(true);
      }
      metrics.push({
        profile,
        tab: 'World tools',
        rows: tools.map((r) => ({ ...r, unoccluded: r.hit })),
      });
      await page.screenshot({
        path: info.outputPath(`touch-${profile.width}x${profile.height}.png`),
      });
    }
    const fingers = await page.evaluate(() => (window as any).__inspectorFingerEvents);
    expect(fingers).toBeGreaterThan(10);
    const fs = await import('node:fs');
    fs.writeFileSync(
      info.outputPath('whole-targets.json'),
      JSON.stringify({ id, fingers, metrics }, null, 2)
    );
    await info.attach('whole-targets', {
      path: info.outputPath('whole-targets.json'),
      contentType: 'application/json',
    });
  });
});
