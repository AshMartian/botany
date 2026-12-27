import { expect, test } from '@playwright/test';

test('Terr-D keeps its own dust and rust through driving, turns and reload', async ({ page }) => {
  await page.route('**/rover-finish.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><body></body>' })
  );
  await page.goto('/rover-finish.html');
  const { sameTruck, anotherTruck } = await page.evaluate(async () => {
    const fixture = '/tests/e2e/rover-finish.ts';
    const { compareRoverFinish } = (await import(fixture)) as typeof import('./rover-finish');
    return compareRoverFinish();
  });
  for (const [pose, fraction] of Object.entries(sameTruck))
    expect(fraction, pose).toBeLessThan(0.002);
  // A blank frame or a disabled weathering shader would also stay identical.
  expect(anotherTruck).toBeGreaterThan(0.04);
});
