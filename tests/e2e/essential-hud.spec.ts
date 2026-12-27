import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
test('essential shortage takes over normal HUD guidance and stays readable', async ({
  page,
}, info) => {
  test.skip(
    !['desktop', 'compact'].includes(info.project.name),
    'Scoped layout check at 1280px and 320px'
  );
  const directory = path.resolve(
    process.env.ORE_UX_EVIDENCE_DIR || 'playtest-results/ore-ux-essential'
  );
  mkdirSync(directory, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/tests/fixtures/essential-hud.html');
  await expect(page.locator('.next-objective')).toContainText('Next:');
  const observations = [];
  for (const reasons of [
    ['Drinking water'],
    ['Drinking water', 'Food', 'Habitat power', 'Enabled housing'],
  ]) {
    await page.evaluate(
      async (reasons) => (window as any).essentialFixture.set(reasons, 21),
      reasons
    );
    const alert = page.getByTestId('essential-shortage-alert');
    await expect(alert).toContainText(reasons.join(' · ') + ' unavailable');
    await expect(alert).toContainText('Evacuation in 00:21');
    await expect(alert).toContainText(
      info.project.name === 'compact' ? 'Build → Craft for guide' : 'Shift+B for guide'
    );
    await expect(page.locator('.next-objective')).toHaveCount(0);
    const layout = await alert.evaluate((el) => {
      const box = el.getBoundingClientRect(),
        readout = el.closest('.readout');
      if (!readout) throw Error('No readout');
      const r = readout.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
        vw: innerWidth,
        vh: innerHeight,
        overflow: el.scrollWidth - el.clientWidth,
        readoutBounds: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
      };
    });
    expect(layout.left).toBeGreaterThanOrEqual(0);
    expect(layout.right).toBeLessThanOrEqual(layout.vw);
    expect(layout.top).toBeGreaterThanOrEqual(0);
    expect(layout.bottom).toBeLessThanOrEqual(layout.vh);
    expect(layout.readoutBounds.right).toBeLessThanOrEqual(layout.vw);
    expect(layout.readoutBounds.bottom).toBeLessThanOrEqual(layout.vh);
    expect(layout.overflow).toBeLessThanOrEqual(1);
    observations.push({ reasons, ...layout });
    await page.screenshot({
      path: path.join(
        directory,
        `${info.project.name}-essential-${reasons.length === 1 ? 'water' : 'all'}.png`
      ),
    });
  }
  await page.evaluate(async () => (window as any).essentialFixture.set(['Drinking water'], 1));
  await expect(page.getByRole('alert')).toContainText('00:01');
  await page.evaluate(async () => (window as any).essentialFixture.set([]));
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.next-objective')).toContainText('Next:');
  expect(errors).toEqual([]);
  const frozen = process.env.STORAGE_QA_ROOT || process.cwd();
  const sourceHashes = Object.fromEntries(
    ['src/views/gui/FieldSurvey.vue', 'src/stores/questStore.ts', 'src/styles/app.sass'].map(
      (file) => [
        file,
        createHash('sha256')
          .update(readFileSync(path.join(frozen, file)))
          .digest('hex'),
      ]
    )
  );
  writeFileSync(
    path.join(directory, `${info.project.name}-essential-measurements.json`),
    JSON.stringify(
      {
        scope:
          'Actual FieldSurvey and global-style fixture; live state updates, no simulation or complete-HUD collision claim',
        observations,
        countdownUpdated: true,
        normalReturned: true,
        pageErrors: errors,
        sourceHashes,
      },
      null,
      2
    )
  );
});
