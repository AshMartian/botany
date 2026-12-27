import { test, expect } from '@playwright/test';

test('local previews fill empty berths and survive refresh without replacing an import', async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Run the real crew service and panel without the terrain renderer.
  await page.route('**/crew-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<div id="app"></div><script type="module" src="/tests/e2e/crew-fixture.ts"></script>',
    })
  );
  const show = async () => {
    await page.getByText('Character rigs', { exact: false }).click();
    await page.getByText('Individual residents', { exact: false }).click();
  };
  await page.goto('/crew-test');
  await show();
  const studio = page.getByRole('dialog');
  await page.getByTestId('customize-resident1').click();
  await studio.getByRole('button', { name: 'Glacier' }).click();
  await studio.getByRole('button', { name: 'Veil' }).click();
  await studio.getByRole('button', { name: 'Spine' }).click();
  await studio.getByRole('button', { name: 'Grid' }).click();
  await expect(studio.getByText(/Drag to orbit/)).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: info.outputPath('wardrobe.png') });
  await studio.getByRole('button', { name: 'Helmet' }).click();
  await studio.getByRole('button', { name: 'Portrait' }).click();
  await studio.getByLabel('Motion').selectOption('Walk');
  const download = page.waitForEvent('download');
  await studio.getByRole('button', { name: 'Export GLB' }).click();
  expect((await download).suggestedFilename()).toMatch(/^001-engineer-.*glb/);
  await studio.getByRole('button', { name: 'Equip suit' }).click();
  await expect(studio).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate local crew' }).click();
  await expect(page.getByText('Saved 7 residents locally.')).toBeVisible({ timeout: 60000 });
  await page.reload();
  await show();
  await expect(page.getByText(/001-engineer-.*glb/)).toBeVisible();
  await expect(page.getByText(/008-surveyor-.*glb/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Generate local crew' })).toBeDisabled();
  await page.getByTestId('customize-resident1').click();
  await expect(studio.getByRole('button', { name: 'Veil' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(studio.getByRole('button', { name: 'Grid' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(studio.getByText(/Drag to orbit/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('Eclipse fits the Lunar yoke and keeps the visor when recolored', async ({ page }, info) => {
  await page.route('**/crew-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<div id="app"></div><script type="module" src="/tests/e2e/crew-fixture.ts"></script>',
    })
  );
  await page.goto('/crew-test');
  await page.getByText('Character rigs', { exact: false }).click();
  await page.getByRole('button', { name: 'Resident 1 wardrobe' }).click();
  const studio = page.getByRole('dialog');
  await studio.getByRole('button', { name: 'Eclipse' }).click();
  await expect(studio.getByRole('button', { name: 'Lunar' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(studio.getByRole('button', { name: 'Helmet' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(studio.getByText(/Drag to orbit/)).toBeVisible();
  await studio.getByRole('button', { name: 'Portrait' }).click();
  await page.waitForTimeout(750);
  await studio.screenshot({ path: info.outputPath('eclipse.png') });
  await studio.getByRole('button', { name: 'Pearl' }).click();
  await studio.getByRole('button', { name: 'Equip suit' }).click();
  await expect(studio).toHaveCount(0);
  await page.reload();
  await page.getByText('Character rigs', { exact: false }).click();
  await page.getByRole('button', { name: 'Resident 1 wardrobe' }).click();
  await expect(studio.getByRole('button', { name: 'Lunar' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
});
