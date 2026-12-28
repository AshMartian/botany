import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
test('atmospheric processes preserve readable status, ledger and shared stock access', async ({
  page,
}, info) => {
  const out = path.resolve('playtest-results/atmospheric-ux', info.project.name);
  mkdirSync(out, { recursive: true });
  const files = [
    'src/views/gui/AtmosphericPanel.vue',
    'src/views/gui/WorldStation.vue',
    'src/views/gui/ProductionPanel.vue',
    'src/views/gui/machineSections.ts',
    'src/models/machines/AtmosphericProcessing.ts',
    'src/models/machines/EmissionLedger.ts',
    'src/views/gui/FactoryBays.vue',
    'src/models/building/CraftingRecipe.ts',
    'src/models/machines/MachineSDK.ts',
    'tests/fixtures/atmospheric-ux.html',
    'tests/e2e/atmospheric-ux.spec.ts',
  ];
  const hashes = () =>
    Object.fromEntries(
      files.map((f) => [f, createHash('sha256').update(readFileSync(f)).digest('hex')])
    );
  const before = hashes(),
    errors: string[] = [],
    checks: any[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/tests/fixtures/atmospheric-ux.html');
  const scope = page.locator('#component-scope'),
    panel = page.getByTestId('atmospheric-panel');
  async function audit(label: string) {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      label + ' document overflow'
    ).toBeLessThanOrEqual(1);
    expect(
      await scope.evaluate((el) => el.scrollWidth - el.clientWidth),
      label + ' console overflow'
    ).toBeLessThanOrEqual(1);
    const controls = scope.locator('button,summary,input');
    for (let i = 0; i < (await controls.count()); i++) {
      const control = controls.nth(i);
      if (!(await control.isVisible())) continue;
      await control.evaluate(el => el.scrollIntoView({block: 'center', inline: 'nearest'}));
      const m = await control.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return {
          label: el.getAttribute('aria-label') || el.textContent?.trim(),
          width: r.width,
          height: r.height,
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          disabled: el.hasAttribute('disabled'),
          clear: !!hit && (hit === el || el.contains(hit)),
        };
      });
      checks.push({ context: label, ...m });
      expect(m.width, label + ' width ' + m.label).toBeGreaterThanOrEqual(44);
      expect(m.height, label + ' height ' + m.label).toBeGreaterThanOrEqual(44);
      expect(m.left).toBeGreaterThanOrEqual(-1);
      expect(m.right).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
      expect(m.top).toBeGreaterThanOrEqual(-1);
      expect(m.bottom).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
      expect(m.clear, label + ' hit ' + m.label).toBe(true);
    }
  }
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('status')).toContainText('Processing atmospheric CO₂');
  await audit('World Sabatier');
  await scope.evaluate(el => { el.scrollTop = 0; });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(out, 'world-sabatier.png') });
  await page.getByRole('button', { name: 'Move items', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Load from pack', exact: true })).toBeVisible();
  await audit('World transfer');
  await page.getByLabel('Quantity', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'world-transfer.png') });
  await page.getByRole('button', { name: 'Back to controls', exact: true }).click();
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Console', exact: true }).click();
  await expect(panel).toBeVisible();
  await audit('Console Sabatier');
  await page.getByRole('button', { name: 'Blocked', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('Output buffer full');
  await panel.getByRole('status').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'console-blocked.png') });
  await page.getByRole('button', { name: 'Panel', exact: true }).click();
  const summary = panel.locator('summary').filter({ hasText: 'Process ledger' });
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(summary.locator('..').locator('dl')).toBeVisible();
  await audit('Open ledger');
  await summary.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'process-ledger.png') });
  await panel.getByTestId('atmospheric-budget').locator('summary').click();
  await expect(panel.getByTestId('temperature-effect')).toContainText('not modelled');
  await expect(panel.getByTestId('atmospheric-budget').locator('dd')).toHaveText(['3','0','11','4']);
  await audit('Atmospheric budget');
  await panel.getByTestId('temperature-effect').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, 'atmospheric-budget.png') });
  await page.getByRole('button', { name: 'Paused', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('Paused');
  await expect(panel.getByRole('button', { name: 'Resume process' })).toBeVisible();
  await page.getByRole('button', { name: 'Loading', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('Loading saved process');
  await expect(panel.getByRole('button', { name: 'Pause process' })).toBeDisabled();
  await page.getByRole('button', { name: 'Running', exact: true }).click();
  await page.getByRole('button', { name: 'MOXIE', exact: true }).click();
  await expect(panel.getByRole('heading', { name: 'MOXIE Oxygen Plant' })).toBeVisible();
  await expect(panel.getByText(/no water is used/)).toBeVisible();
  await audit('MOXIE');
  await scope.evaluate(el => { el.scrollTop = 0; });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(out, 'moxie.png') });
  await page.getByRole('button', { name: 'Factory', exact: true }).click();
  await expect(page.getByTestId('factory-send-oxygen')).toBeVisible();
  await expect(page.getByTestId('factory-send-slag')).toBeVisible();
  await expect(page.getByTestId('factory-collect-oxygen')).toBeVisible();
  await expect(page.getByTestId('factory-collect-slag')).toBeVisible();
  await expect(page.getByTestId('factory-send-iron')).toHaveCount(0);
  await page.getByTestId('factory-batches').fill('2');
  await expect(page.getByTestId('factory-order-summary')).toContainText('2 Oxygen');
  await expect(page.getByTestId('factory-order-summary')).toContainText('2 Slag');
  const power = page.getByTestId('factory-process-power');
  await expect(power).toHaveText('24 kW while processing · wired factory required');
  expect(await power.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await power.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(out, 'factory-process-power.png') });
  await audit('Factory three co-products');
  await page.getByTestId('factory-send-slag').evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(out, 'factory-coproduct-controls.png') });
  expect(errors).toEqual([]);
  const after = hashes();
  expect(after).toEqual(before);
  writeFileSync(
    path.join(out, 'quality.json'),
    JSON.stringify(
      {
        scope:
          'Real Vue/Pinia component fixture, Chromium viewport/touch emulation; no paid game, 3D, physical-device or performance certification',
        viewport: page.viewportSize(),
        before,
        after,
        errors,
        checks,
      },
      null,
      2
    )
  );
});
