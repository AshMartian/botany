import { seedLegacyTerrainLocation } from './helpers/excavatorReview';
import { captureUi } from './helpers/uiAudit';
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
    await seedLegacyTerrainLocation(page);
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
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, [id]);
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
    await expect(inspector.getByRole('spinbutton', { name: 'Quantity', exact: true })).toHaveCount(
      0
    );
    await inspector.getByRole('button', { name: 'Configure in 3D', exact: true }).click();
    const world = page.getByTestId('world-build-view');
    await expect(world).toHaveAttribute('data-camera', 'drone');
    inspector = world.getByTestId('building-inspector');
    await expect(inspector).toHaveCount(1);
    await expect(page.getByTestId('machine-building-inspector')).toHaveCount(0);
    await inspector.getByRole('tab', { name: 'Operate', exact: true }).click();
    await expect(inspector.getByRole('spinbutton', { name: 'Batches', exact: true })).toHaveValue(
      '7'
    );
    await inspector.getByRole('tab', { name: 'Inventory', exact: true }).click();
    await expect(inspector.getByRole('spinbutton', { name: 'Quantity', exact: true })).toHaveCount(
      0
    );
    await inspector.getByRole('tab', { name: 'Operate', exact: true }).click();
    await expect(
      inspector.getByRole('button', {
        name: /Expand building inspector|Collapse building inspector|Shrink building inspector/,
      })
    ).toHaveCount(0);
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
    await inspector.getByRole('combobox', { name: 'Building task', exact: true }).click();
    await page.getByRole('option', { name: 'Craft', exact: true }).click();
    await inspector.getByRole('button', { name: 'Craft Wire details', exact: true }).click();
    const recipeDetails = page.getByRole('dialog', { name: 'Craft Wire', exact: true });
    await expect(recipeDetails).toBeVisible();
    await expect(inspector.getByRole('button', { name: /portable kits/i })).toHaveCount(0);
    await expect(inspector.getByRole('checkbox', { name: /Storage/i })).toHaveCount(0);
    if (screen.width >= 800) {
      await expect(recipeDetails).toHaveAttribute('data-placement', 'dock-left');
      const owner = await inspector.boundingBox(),
        details = await recipeDetails.boundingBox();
      if (!owner || !details) throw Error('Missing real crafting panel geometry');
      expect(details.x + details.width).toBeLessThanOrEqual(owner.x - 8 + 0.1);
    }
    const unavailable = inspector.locator('article.unavailable .recipe-select').first();
    expect(await unavailable.evaluate((el) => getComputedStyle(el).filter)).toBe('saturate(0)');
    await captureUi(page, info, screen.name + '-craft-details.png');
    await inspector.getByTestId('craft-button-craft_wire').click();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const q = '/src/stores/inventoryStore.ts';
          return (await import(q)).useInventoryStore().getItemById('wire')?.quantity ?? 0;
        })
      )
      .toBe(3);
    await expect(recipeDetails).toBeVisible();
    // On compact phones the details popover can cover the tab targets.
    if (screen.name === 'compact') {
      await captureUi(page, info, 'compact-after-craft.png');
      await recipeDetails.getByRole('button', { name: 'Close Craft Wire' }).tap();
      await expect(recipeDetails).toBeHidden();
    }
    console.log(screen.name + ': paid craft complete; auditing tabs');
    const measurements: any[] = [];
    for (const name of ['Operate', 'Inventory', 'Connections', 'Manage']) {
      await inspector.getByRole('tab', { name, exact: true }).click();
      // Capture the player's view before the hit checks scroll every control into view.
      if (info.project.metadata.uiAudit)
        await captureUi(page, info, `${screen.name}-${name}-entry.png`);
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
          const style = getComputedStyle(el);
          if (
            style.visibility === 'hidden' ||
            Number(style.opacity) === 0 ||
            style.pointerEvents === 'none'
          )
            continue;
          el.scrollIntoView({ block: 'nearest', inline: 'nearest' });

          const bounds = el.getBoundingClientRect();
          // The sibling Craft action owns the tile's bottom-right. Keep a separate full44px details target.
          const r = el.matches('.recipe-select')
            ? { x: bounds.x + 2, y: bounds.y + 2, width: 44, height: 44 }
            : bounds;
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          result.push({
            text: (el.getAttribute('aria-label') || el.textContent || '').trim(),
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            fullWidth: bounds.width,
            fullHeight: bounds.height,
            hit: hit === el || (!!hit && el.contains(hit)),
          });
        }
        return result;
      });
      for (const control of checked) {
        expect(control.height, name + ': ' + control.text).toBeGreaterThanOrEqual(43.9);
        expect(control.fullWidth, name + ': ' + control.text).toBeGreaterThanOrEqual(43.9);
        expect(control.fullHeight, name + ': ' + control.text).toBeGreaterThanOrEqual(43.9);
        expect(control.x, name + ': ' + control.text).toBeGreaterThanOrEqual(-0.5);
        expect(control.x + control.width, name + ': ' + control.text).toBeLessThanOrEqual(
          screen.width + 0.5
        );
        expect(control.hit, name + ': ' + control.text).toBe(true);
      }
      measurements.push({ tab: name, controls: checked });
      await captureUi(page, info, `${screen.name}-${name}.png`);
    }
    await inspector.getByRole('tab', { name: 'Operate', exact: true }).click();
    await inspector.getByRole('button', { name: 'Configure in 3D', exact: true }).click();
    await expect(world.getByTestId('structure-plan')).toBeVisible();
    inspector = world.getByTestId('building-inspector');
    await expect(inspector).toHaveCount(1);
    await page.locator('[data-spatial-point="cargo"]').click();
    await expect(inspector.getByRole('tab', { name: 'Inventory', exact: true })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(
      await inspector.locator('.inspector-content').evaluate((el) => el.clientHeight)
    ).toBeGreaterThan(80);
    await expect(inspector.getByRole('spinbutton', { name: 'Quantity', exact: true })).toHaveCount(
      0
    );
    await captureUi(page, info, `${screen.name}-spatial-inventory.png`);
    await inspector.getByRole('button', { name: 'Close building inspector', exact: true }).click();
    await expect(world.getByTestId('structure-plan')).toBeHidden();
    await inspector.getByRole('tab', { name: 'Manage', exact: true }).click();
    expect(await inspector.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1
    );
    const bounds = await inspector.boundingBox();
    if (!bounds) throw Error('Missing inspector bounds');
    expect(bounds.x + bounds.width).toBeGreaterThan(screen.width - 20);
    await inspector.getByRole('button', { name: 'Close building inspector', exact: true }).click();
    await world.locator('[data-pin="' + id + '"]').click();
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
    await seedLegacyTerrainLocation(page);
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
      const seedModule = '/scripts/qa/seed-sites.ts';
      await (await import(seedModule)).seedSites(b, [id]);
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
    await inspector.getByRole('combobox', { name: 'Building task', exact: true }).tap();
    await page.getByRole('option', { name: 'Craft', exact: true }).tap();
    await inspector.getByRole('button', { name: 'Craft Wire details', exact: true }).tap();
    await inspector.getByTestId('craft-button-craft_wire').tap();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const ip = '/src/stores/inventoryStore.ts';
          return (await import(ip)).useInventoryStore().getItemById('wire')?.quantity ?? 0;
        })
      )
      .toBe(3);
    await inspector.getByRole('button', { name: 'Configure in 3D', exact: true }).tap();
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
            // Hover-only actions are not visible targets. The selected tile's
            // action is checked separately from its sibling details button.
            const style = getComputedStyle(el);
            if (
              style.visibility === 'hidden' ||
              Number(style.opacity) === 0 ||
              style.pointerEvents === 'none'
            )
              continue;
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const bounds = el.getBoundingClientRect();
            // A recipe tile deliberately overlays its separate Craft action at
            // bottom-right. Audit a full 44px details target at top-left, and
            // audit the Craft target independently below; neither may be occluded.
            const r = el.matches('.recipe-select')
              ? { x: bounds.x + 2, y: bounds.y + 2, width: 44, height: 44 }
              : bounds;
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            data.push({
              text: (el.getAttribute('aria-label') || el.textContent || '').trim(),
              x: r.x,
              y: r.y,
              width: r.width,
              height: r.height,
              fullWidth: bounds.width,
              fullHeight: bounds.height,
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
          expect(row.fullWidth, label).toBeGreaterThanOrEqual(43.9);
          expect(row.fullHeight, label).toBeGreaterThanOrEqual(43.9);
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
      if (profile.height <= 450) {
        // The short landscape inspector takes the toolbar's space.
        expect(tools).toHaveLength(0);
      } else {
        expect(tools.map((row) => row.text)).toEqual(['Manage', 'Structures', 'Site tools', 'Done']);
        const trigger = world.getByRole('button', { name: 'Site tools', exact: true });
        await trigger.tap();
        const menu = world.getByRole('menu', { name: 'Site tools' });
        await expect(menu.getByRole('menuitem')).toHaveText([
          'Terrain', 'Roads', 'Wire', 'Pipe', 'Conveyor', 'Craft', 'Site Plan',
        ]);
        await trigger.tap();
        await expect(menu).toBeHidden();
      }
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
      await captureUi(page, info, `touch-${profile.width}x${profile.height}.png`);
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

for (const profile of [
  { name: 'desktop', width: 1280, height: 820, touch: false },
  { name: 'compact touch', width: 320, height: 640, touch: true },
])
  test(
    'configuration header and connection Back preserve caller on ' + profile.name,
    async ({ browser }, info) => {
      test.setTimeout(240000);
      const context = await browser.newContext({
        viewport: { width: profile.width, height: profile.height },
        hasTouch: profile.touch,
        isMobile: profile.touch,
      });
      const page = await context.newPage(),
        errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const press = async (button: import('@playwright/test').Locator) =>
        profile.touch ? button.tap({ timeout: 15000 }) : button.click({ timeout: 15000 });
      await seedLegacyTerrainLocation(page);
      await page.goto('/?quality=low');
      await press(page.locator('.play .button').first());
      await page.waitForFunction(
        () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
        null,
        { timeout: 90000 }
      );
      await expect(page.locator('#loading_overlay')).toBeHidden();
      const id = await page.evaluate(async () => {
        const bp = '/src/stores/buildingStore.ts',
          pp = '/src/stores/productionStore.ts',
          mp = '/src/stores/machineStore.ts';
        const b = (await import(bp)).useBuildingStore(),
          p = (await import(pp)).useProductionStore();
        const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 6, 7);
        const seedModule = '/scripts/qa/seed-sites.ts';
        await (await import(seedModule)).seedSites(b, [id]);
        await p.load();
        (await import(mp)).useMachineStore().openMachine(id, 'replicator_01');
        return id;
      });
      const stock = () =>
        page.evaluate(async (id) => {
          const pp = '/src/stores/productionStore.ts',
            ip = '/src/stores/inventoryStore.ts',
            sp = '/src/stores/sitePlanStore.ts';
          return JSON.stringify({
            // The first simulation tick can materialize an empty buffer during inspection.
            stock: (await import(pp)).useProductionStore().data.units[id]?.stock ?? {},
            pack: (await import(ip)).useInventoryStore().items,
            lines: (await import(sp)).useSitePlanStore().lines,
          });
        }, id);
      const before = await stock();
      let inspector = page
        .getByTestId('machine-building-inspector')
        .getByTestId('building-inspector');
      await expect(inspector.getByRole('combobox', { name: 'Building task' })).toBeVisible();
      await expect(inspector.locator('.heading-actions button')).toHaveCount(2);
      const configure = inspector.getByRole('button', { name: 'Configure in 3D', exact: true });
      expect(await configure.textContent()).toBe('');
      expect(
        await configure.locator('svg').evaluate((el) => el.getBoundingClientRect().width)
      ).toBeLessThanOrEqual(16.1);
      await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('7');
      await press(inspector.getByRole('tab', { name: 'Inventory', exact: true }));
      await expect(
        inspector.getByRole('spinbutton', { name: 'Quantity', exact: true })
      ).toHaveCount(0);
      await press(inspector.getByRole('tab', { name: 'Connections', exact: true }));
      const ports = ['Power in', 'Oxygen pipe in', 'Conveyor in'];
      const openPort = async (name: string) => {
        const gases = inspector.locator('.gas-ports:not([open]) > summary');
        if (name === 'Oxygen pipe in' && (await gases.isVisible())) await press(gases);
        await press(inspector.getByRole('button', { name, exact: true }));
      };
      for (const name of ports) {
        await openPort(name);
        const world = page.getByTestId('world-build-view');
        const back = world.getByTestId('connection-back');
        await expect(back).toBeVisible();
        const geometry = await back.evaluate((el) => {
          const a = el.getBoundingClientRect(),
            b = el.parentElement!.querySelector('strong')!.getBoundingClientRect();
          return {
            width: a.width,
            height: a.height,
            x: a.x,
            y: a.y,
            right: a.right,
            bottom: a.bottom,
            titleX: b.x,
            hit: el.contains(document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2)),
          };
        });
        expect(geometry.width).toBeGreaterThanOrEqual(43.9);
        expect(geometry.height).toBeGreaterThanOrEqual(43.9);
        expect(geometry.x).toBeGreaterThanOrEqual(0);
        expect(geometry.y).toBeGreaterThanOrEqual(0);
        expect(geometry.right).toBeLessThanOrEqual(profile.width + 0.5);
        expect(geometry.bottom).toBeLessThanOrEqual(profile.height + 0.5);
        expect(geometry.titleX).toBeGreaterThanOrEqual(geometry.right);
        expect(geometry.hit).toBe(true);
        await press(back);
        await expect(world).toHaveCount(0);
        await expect(
          inspector.getByRole('tab', { name: 'Connections', exact: true })
        ).toHaveAttribute('aria-selected', 'true');
      }
      await press(inspector.getByRole('button', { name: 'Configure in 3D', exact: true }));
      const world = page.getByTestId('world-build-view');
      await expect(world).toHaveAttribute('data-camera', 'drone');
      inspector = world.getByTestId('building-inspector');
      for (const name of ports) {
        await openPort(name);
        await press(world.getByTestId('connection-back'));
        await expect(
          inspector.getByRole('tab', { name: 'Connections', exact: true })
        ).toHaveAttribute('aria-selected', 'true');
      }
      await press(inspector.getByRole('tab', { name: 'Operate', exact: true }));
      await expect(inspector.getByRole('spinbutton', { name: 'Batches', exact: true })).toHaveValue(
        '7'
      );
      await captureUi(page, info, 'title-actions.png');
      await expect(
        inspector.getByRole('button', {
          name: /Collapse building inspector|Expand building inspector|Shrink building inspector/,
        })
      ).toHaveCount(0);
      for (const kind of ['wire', 'pipe', 'belt']) {
        await press(inspector.getByRole('button', { name: 'Configure in 3D', exact: true }));
        const point = world.locator('[data-spatial-point="' + kind + '"]');
        await expect(point).toBeVisible();
        if (kind === 'wire') await captureUi(page, info, 'port-labels.png');
        await press(point);
        const spatial = world.getByTestId('structure-plan');
        await expect(spatial).toHaveAttribute('data-feature', kind);
        await press(spatial.getByRole('button', { name: 'Add supply', exact: true }));
        await expect(world.getByTestId('connection-back')).toBeVisible();
        if (kind === 'wire') await captureUi(page, info, 'connection-back.png');
        await press(world.getByTestId('connection-back'));
        await expect(spatial).toHaveAttribute('data-feature', kind);
        await press(world.getByRole('button', { name: 'Back to machine', exact: true }));
        await expect(spatial).toBeHidden();
      }
      await press(inspector.getByRole('tab', { name: 'Inventory', exact: true }));
      await expect(
        inspector.getByRole('spinbutton', { name: 'Quantity', exact: true })
      ).toHaveCount(0);
      expect(await stock()).toBe(before);
      expect(errors).toEqual([]);
      await context.close();
    }
  );

test('rename a paid building and review dismantling without spending or losing the site', async ({
  browser,
}, info) => {
  test.setTimeout(150000);
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  try {
    await seedLegacyTerrainLocation(page);
    async function play() {
      await page.goto('/?quality=low');
      await page.locator('.play .button').first().tap();
      await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
      await expect(page.locator('#loading_overlay')).toBeHidden();
    }
    await play();
    await page.evaluate(async () => {
      const ip = '/src/stores/inventoryStore.ts';
      const pack = (await import(ip)).useInventoryStore();
      await pack.addItem(pack.currentPlayerId, pack.createItemFromId('regolith', 6));
    });
    await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
    await page.getByTestId('blueprint-replicator_01').tap();
    await page.getByTestId('build-blueprint-replicator_01').tap();
    await page.getByTestId('world-place').tap();
    await page.getByTestId('open-inspector').tap();
    const inspector = page.getByTestId('building-inspector');
    await inspector.getByRole('tab', { name: 'Manage' }).tap();
    const field = inspector.getByLabel('Building name', { exact: true });
    const original = await inspector.getByRole('heading', { level: 2 }).innerText();
    await expect(field).toHaveValue(original);
    await field.fill('Discard');
    await field.press('Escape');
    await expect(field).toHaveValue(original);
    await field.fill('West mine');
    await field.press('Enter');
    await expect(inspector.getByRole('heading', { level: 2 })).toHaveText('West mine');
    await field.fill('South ridge');
    await field.blur();
    await expect(inspector.getByRole('heading', { level: 2 })).toHaveText('South ridge');
    await inspector.locator('summary').filter({ hasText: 'Recover and dismantle' }).tap();
    const quote = inspector.getByTestId('salvage-preview');
    await expect(quote).toContainText(
      'Recover 1 Regolith within 8 m of this site. Lose 2 Regolith.'
    );
    await inspector.getByRole('button', { name: 'Dismantle', exact: true }).tap();
    await inspector.getByRole('button', { name: 'Confirm dismantle', exact: true }).scrollIntoViewIfNeeded();
    await captureUi(page, info, 'paid-recovery.png');
    await page.getByRole('button', { name: 'Done', exact: true }).tap();
    await play();
    const result = await page.evaluate(async () => {
      const bp = '/src/stores/buildingStore.ts',
        ip = '/src/stores/inventoryStore.ts',
        cp = '/src/stores/colonyStore.ts';
      const sites = (await import(bp)).useBuildingStore().placedBuildings;
      return {
        count: sites.length,
        label: (await import(cp)).useColonyStore().data.names[sites[0]?.id],
        regolith: (await import(ip)).useInventoryStore().getItemById('regolith')?.quantity,
      };
    });
    expect(result).toEqual({ count: 1, label: 'South ridge', regolith: 3 });
  } finally {
    await page.close();
  }
});
