import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
test('placement explanation stays inside the action dock and away from the reticle', async ({
  page,
}, info) => {
  const out = path.resolve(
    process.env.PLACEMENT_FEEDBACK_EVIDENCE_DIR ||
      'playtest-results/automation-ux/placement-feedback'
  );
  mkdirSync(out, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/scripts/qa/placement-feedback-fixture.html');
  const reason = page.getByTestId('placement-reason'),
    prompt = page.getByRole('status', { name: 'Placement controls' });
  await expect(reason).toContainText('Move until Build is available');
  await expect(reason).toBeDisabled();
  const measurements = [];
  for (const tool of [false, true]) {
    await page.evaluate((equipped) => {
      const f = (window as any).placementFixture;
      f.inventory.items = equipped
        ? [
            {
              ...f.productionItem('pickaxe', 1),
              stackId: 'test-hand',
              position: { type: 'hotbar', index: 0 },
            },
          ]
        : [];
    }, tool);
    await expect(prompt).toContainText('Excavation nearby');
    await expect(prompt).not.toHaveClass(/working/);
    const r = await reason.boundingBox(),
      p = await prompt.boundingBox(),
      h = await page.getByLabel('Reference hotbar area').boundingBox();
    if (!r || !p || !h) throw Error('Missing feedback geometry');
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
    expect(r.y).toBeGreaterThanOrEqual(p.y);
    expect(r.y + r.height).toBeLessThanOrEqual(p.y + p.height);
    expect(r.x).toBeGreaterThan((page.viewportSize()?.width ?? 0) / 2 + 10);
    for (const label of ['Cancel', 'Rotate left', 'Rotate right']) {
      const button = prompt.getByRole('button', { name: label });
      await expect(button).toBeInViewport({ ratio: 0.99 });
      expect(
        await button.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          );
        })
      ).toBe(true);
    }
    expect(p.y + p.height).toBeLessThanOrEqual(h.y - 4);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
    const overflow = await reason.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    expect(await reason.evaluate((el) => getComputedStyle(el).letterSpacing)).toBe('normal');
    measurements.push({ tool, reason: r, prompt: p, hotbar: h, overflow });
    await page.screenshot({
      path: path.join(out, `${info.project.name}-${tool ? 'tool' : 'normal'}.png`),
    });
  }
  await page.evaluate(() => {
    const f = (window as any).placementFixture;
    f.buildings.cancelPlacement();
    f.player.clearInteractions();
  });
  await expect(reason).toHaveCount(0);
  await expect(page.getByRole('status', { name: 'Placement controls' })).toHaveCount(0);
  const sourceSha256 = Object.fromEntries(
    [
      'src/views/gui/Crosshair.vue',
      'src/views/gui/CrosshairTooltip.vue',
      'src/views/gui/GameplayActionDock.vue',
      'src/services/PlacementFeedback.ts',
      'src/services/interactionHandlers/BuildingPlacementInteractionHandler.ts',
    ].map((file) => [
      file,
      createHash('sha256')
        .update(readFileSync(path.join(process.env.AUTOMATION_UX_ROOT || process.cwd(), file)))
        .digest('hex'),
    ])
  );
  expect(errors).toEqual([]);
  writeFileSync(
    path.join(out, `${info.project.name}.json`),
    JSON.stringify(
      {
        scope:
          'Actual Crosshair/CrosshairTooltip components with seeded error/actions; no safety-policy or paid-gameplay qualification',
        viewport: page.viewportSize(),
        measurements,
        errors,
        sourceSha256,
      },
      null,
      2
    ) + '\n'
  );
});
