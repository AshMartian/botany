import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
// Real Vue/Pinia presentation fixture. No game simulation, transaction or economy certification.
test('factory orders and water custody remain readable and keyboard operable', async ({
  page,
}, info) => {
  const out = path.resolve('playtest-results/automation-panels-ux', info.project.name);
  mkdirSync(out, { recursive: true });
  const files = [
    'FactoryBays',
    'UtilityPanel',
    'IconSelect',
    'QuantityControl',
    'WorldStation',
    'FactoryBelts',
    'MachineJobPanel',
    'ResourceItemIcon',
  ].map((n) => 'src/views/gui/' + n + '.vue');
  files.push(
    'src/views/gui/InfoTooltip.vue',
    'src/views/gui/FactoryFloor.vue',
    'src/views/gui/StockView.vue',
    'src/models/machines/FactoryStarters.ts',
    'src/models/machines/FactoryBays.ts',
    'tests/fixtures/automation-panels-ux.html'
  );
  const appRoot = process.env.AUTOMATION_UX_ROOT || process.cwd();
  const executedTest = {
    path: 'tests/e2e/automation-panels-ux.spec.ts',
    sha256: createHash('sha256')
      .update(readFileSync(path.join(process.cwd(), 'tests/e2e/automation-panels-ux.spec.ts')))
      .digest('hex'),
  };
  const hashes = () =>
    Object.fromEntries(
      files.map((f) => [
        f,
        createHash('sha256')
          .update(readFileSync(path.join(appRoot, f)))
          .digest('hex'),
      ])
    );
  const before = hashes(),
    errors: string[] = [],
    checks: any[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/tests/fixtures/automation-panels-ux.html');
  const scope = page.locator('#component-scope');
  await expect(page.getByTestId('factory-batches')).toBeVisible();
  async function audit(label: string) {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      label + ' body overflow'
    ).toBeLessThanOrEqual(1);
    expect(
      await scope.evaluate((el) => el.scrollWidth - el.clientWidth),
      label + ' content overflow'
    ).toBeLessThanOrEqual(1);
    const controls = scope.locator('button:not(:disabled), input:not(:disabled), summary');
    for (let i = 0; i < (await controls.count()); i++) {
      const el = controls.nth(i);
      if (!(await el.isVisible())) continue;
      await el.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
      const data = await el.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          cx = r.left + r.width / 2,
          cy = r.top + r.height / 2,
          hit = document.elementFromPoint(cx, cy);
        return {
          label: el.getAttribute('aria-label') || el.textContent?.trim(),
          width: r.width,
          height: r.height,
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          hit: !!hit && (hit === el || el.contains(hit)),
        };
      });
      checks.push({ context: label, ...data });
      writeFileSync(
        path.join(out, 'partial-quality.json'),
        JSON.stringify({ before, errors, checks }, null, 2)
      );
      expect(data.hit, label + ' ' + data.label + ' hit').toBe(true);
      expect(data.left).toBeGreaterThanOrEqual(-1);
      expect(data.right).toBeLessThanOrEqual((page.viewportSize()?.width || 0) + 1);
      expect(data.height, label + ' ' + data.label + ' height').toBeGreaterThanOrEqual(44);
    }
  }
  await page.getByRole('button', { name: 'Increase Batches by 5', exact: true }).click();
  await expect(page.getByTestId('factory-batches')).toHaveValue('6');
  const recipe = page.getByTestId('factory-recipe');
  await recipe.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('listbox', { name: 'Recipe', exact: true })).toBeVisible();
  const popup = page.locator('.icon-select-popup');
  const box = await popup.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await page.screenshot({ path: path.join(out, 'factory-recipe-picker.png') });
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(recipe).toBeFocused();
  await recipe.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(recipe).toBeFocused();
  await recipe.press('Tab');
  await expect(
    page.getByRole('button', { name: 'Decrease Batches by 1', exact: true })
  ).toBeFocused();
  await audit('Factory idle');
  await recipe.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'factory-order.png') });
  await page.locator('[data-state="Empty"]').click();
  await page.getByText('Build a production line', { exact: true }).click();
  await page.getByTestId('factory-starter-select').click();
  await page.getByRole('option', { name: /^Wire from ore/ }).click();
  await expect(page.getByTestId('factory-starter-select')).toHaveAttribute('data-value', 'ore');
  await audit('Factory empty');
  await page.getByTestId('factory-starter-select').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'factory-starter.png') });
  await page.locator('[data-state="Running"]').click();
  await audit('Factory queued');
  await page.getByTestId('factory-stop').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'factory-queued.png') });
  await page.locator('[data-context="Water"]').click();
  await page.getByRole('button', { name: 'Increase Litres by 10', exact: true }).click();
  await expect(page.getByTestId('water-litres')).toHaveValue('11');
  await expect(page.getByTestId('water-bottle')).toBeDisabled();
  await expect(page.getByTestId('water-fill')).toBeEnabled();
  await audit('Water');
  await page.getByTestId('water-litres').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'water-controls.png') });
  await page.getByTestId('water-retry').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'water-recovery.png') });
  for (const context of ['Processor', 'Storage']) {
    await page.locator('[data-context="' + context + '"]').click();
    await audit(context);
    await scope.screenshot({ path: path.join(out, context.toLowerCase() + '.png') });
    if (context === 'Storage') {
      await scope.getByRole('button', { name: 'Move items', exact: true }).click();
      const transfer = scope.getByRole('combobox', { name: 'Transfer item', exact: true });
      await transfer.click();
      await page.getByRole('searchbox', { name: 'Search Transfer item' }).fill('Iron Ore');
      await page.keyboard.press('Enter');
      await expect(transfer).toHaveAttribute('data-value', 'iron_ore');
      await expect(transfer).toBeFocused();
      await transfer.press('Tab');
      await expect(scope.getByRole('spinbutton', { name: 'Quantity', exact: true })).toBeFocused();
      await scope.getByRole('button', { name: 'Increase Quantity by 100', exact: true }).click();
      await expect(scope.getByRole('spinbutton', { name: 'Quantity', exact: true })).toHaveValue(
        '101'
      );
      await audit('Storage transfer');
      await scope.screenshot({ path: path.join(out, 'storage-transfer.png') });
    }
  }
  const after = hashes();
  writeFileSync(
    path.join(out, 'quality.json'),
    JSON.stringify(
      {
        scope:
          'real Vue/Pinia component fixture; no gameplay dialog focus trap, simulation, payment or economy measurement',
        appRoot,
        executedTest,
        viewport: page.viewportSize(),
        before,
        after,
        sourceStable: JSON.stringify(before) === JSON.stringify(after),
        errors,
        checks,
      },
      null,
      2
    )
  );
  expect(errors).toEqual([]);
  expect(after).toEqual(before);
});
