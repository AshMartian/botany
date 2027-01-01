import {
  actualEntry,
  nativeReady,
  settlePlayerSave,
  requireContinuation,
} from './conveyor-common.mjs';
async function whole(qa, locator, label, min = 0) {
  const r = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: r.x,
      y: r.y,
      w: r.width,
      h: r.height,
      inside:
        r.x >= -0.5 && r.y >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5,
      hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
    };
  });
  qa.check(label, r.inside && (!min || (r.w >= min && r.h >= min && r.hit)), r);
  return r;
}
async function inspect(qa, entry) {
  const { page, activate: a } = qa,
    panel = page.getByTestId('building-inspector'),
    ui = await qa.world();
  if (await panel.isVisible())
    await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
  await a(ui.getByRole('button', { name: 'Manage', exact: true }));
  if (entry === 'flow') {
    await a(ui.getByTestId('world-flow'));
    const picker = page.getByRole('combobox', { name: 'Find machine or route', exact: true });
    await a(picker);
    const list = await picker.getAttribute('aria-controls');
    await a(
      page
        .locator('#' + list)
        .locator('[role=option][data-value=' + JSON.stringify(qa.aliases.processor) + ']')
    );
    await a(page.getByRole('button', { name: 'Manage station', exact: true }));
    await panel.waitFor();
    qa.log('normal-flow-inspector-entry', { id: qa.aliases.processor });
    return { panel, ui };
  }

  const pin = ui.locator('[data-pin=' + JSON.stringify(qa.aliases.processor) + ']');
  for (let n = 0; n < 12; n++) {
    try {
      await pin.focus({ timeout: 500 });
      await pin.click({ trial: true, timeout: 500 });
      break;
    } catch {
      await a(ui.getByRole('button', { name: 'Zoom out', exact: true }));
    }
  }
  await a(pin);
  await panel.waitFor();
  return { panel, ui };
}
export default (options) => {
  requireContinuation(options);
  let expectedWater;
  return {
    mode: 'fixture',
    touch: options.touch === 'true',
    timeout: 360000,
    hypothesis:
      'Narrow source candidate repairs book target, compact craft rows, gas disclosure/back and planning-water controls without changing retained paid work or reload state.',
    async run(qa) {
      const { page, activate: a } = qa;
      await nativeReady(qa);
      if (options.url) await actualEntry(qa, 'final-public-entry-before');
      const baseline = await qa.state();
      qa.check(
        'retained-colony-restored',
        Object.values(qa.aliases).every((id) => baseline.sites.some((s) => s.id === id)),
        { aliases: qa.aliases, sites: baseline.sites }
      );
      const profiles = candidateProfiles(qa.touch, options);
      for (const viewport of profiles) {
        await page.setViewportSize(viewport);
        qa.log('candidate-viewport', viewport);
        if (options['skip-verified'] !== 'true') {
          const { panel, ui } = await inspect(qa, options['inspector-entry']);
          await whole(qa, panel, 'inspector-whole-' + viewport.width);
          await a(panel.getByRole('tab', { name: 'Connections', exact: true }));
          const summary = panel.locator('.gas-ports summary');
          await whole(qa, summary, 'gas-summary-' + viewport.width, 44);
          qa.check(
            'gas-initially-collapsed-' + viewport.width,
            !(await panel.getByRole('button', { name: 'Oxygen pipe in', exact: true }).isVisible()),
            {}
          );
          await qa.checkpoint('gas-closed-' + viewport.width);
          await a(summary);
          const oxygen = panel.getByRole('button', { name: 'Oxygen pipe in', exact: true });
          await oxygen.scrollIntoViewIfNeeded();
          await whole(qa, oxygen, 'oxygen-native-target-' + viewport.width, 44);
          await qa.checkpoint('gas-open-' + viewport.width);
          await a(oxygen);
          const back = ui.getByTestId('connection-back');
          await whole(qa, back, 'connection-back-' + viewport.width, 44);
          await qa.checkpoint('oxygen-draft-' + viewport.width);
          await a(back);
          await panel.waitFor();
          await whole(qa, panel, 'return-same-inspector-' + viewport.width);
          qa.check(
            'returned-selected-building-' + viewport.width,
            await page.evaluate(
              (id) => window.__colonyStores().get('building-inspector').activeId === id,
              qa.aliases.processor
            ),
            {}
          );
          const current = await qa.state();
          qa.check(
            'draft-no-paid-work-' + viewport.width,
            JSON.stringify(current.inventory) === JSON.stringify(baseline.inventory) &&
              JSON.stringify(current.production.lines) ===
                JSON.stringify(baseline.production.lines),
            {}
          );
          await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
          await a(ui.getByRole('button', { name: 'Structures', exact: true }));
          await page
            .getByRole('searchbox', { name: 'Search structures', exact: true })
            .fill('Atmospheric Exchange');
          await a(page.getByRole('button', { name: 'Atmospheric Exchange', exact: true }));
          await a(page.getByRole('button', { name: 'How to make Exchange Membrane', exact: true }));
          const guide = page.getByTestId('resource-recipe-guide');
          await guide.waitFor();
          qa.check(
            'factory-guide-no-manual-craft-' + viewport.width,
            (await guide.locator('[role=note]').innerText()).includes('buffer') &&
              (await guide.locator('[data-testid^=ingredient-craft-]').count()) === 0,
            { text: await guide.innerText() }
          );
          await qa.checkpoint('machine-guide-factory-' + viewport.width);
          await a(guide.getByRole('button', { name: 'How to make Fiber Roll', exact: true }));
          qa.check(
            'replicator-guide-no-manual-craft-' + viewport.width,
            (await guide.locator('[role=note]').innerText()).includes('buffer') &&
              (await guide.locator('[data-testid^=ingredient-craft-]').count()) === 0,
            { text: await guide.innerText() }
          );
          await qa.checkpoint('machine-guide-fiber-' + viewport.width);
          await a(guide.getByRole('button', { name: 'Back to Exchange Membrane', exact: true }));
          await a(guide.getByRole('button', { name: 'Back to Atmospheric Exchange', exact: true }));
          if (qa.touch) await a(page.locator('.catalog-popover:visible > header button').first());
          else await page.keyboard.press('Escape');
        }
        await qa.tool('Craft');
        const book = page.getByTestId('catalog-recipes');
        await whole(qa, book, 'recipe-book-target-' + viewport.width, 44);
        await qa.checkpoint('craft-entry-' + viewport.width);
        await a(book);
        await page.getByTestId('recipe-book').waitFor();
        await qa.checkpoint('recipe-book-open-' + viewport.width);
        await a(page.getByTestId('recipe-back'));
        await page.locator('.craft-catalog').waitFor();
        const card = page.locator('.craft-catalog .recipe-select').last();
        await a(card);
        const clear = await card.evaluate((button) => {
          const r = button.getBoundingClientRect(),
            actions = [...button.parentElement.children].filter(
              (e) =>
                e !== button &&
                e.tagName === 'BUTTON' &&
                getComputedStyle(e).visibility !== 'hidden'
            );
          const bottom = Math.min(r.bottom, ...actions.map((e) => e.getBoundingClientRect().top)),
            h = bottom - r.y,
            cx = r.x + r.width / 2,
            cy = r.y + h / 2;
          return {
            w: r.width,
            h,
            clear44:
              r.width >= 44 &&
              h >= 44 &&
              [-21.5, 0, 21.5].every((dx) =>
                [-21.5, 0, 21.5].every(
                  (dy) => document.elementFromPoint(cx + dx, cy + dy)?.closest('button') === button
                )
              ),
          };
        });
        qa.check('craft-details-clear44-' + viewport.width, clear.clear44, clear);
        const tile = await whole(qa, card.locator('..'), 'craft-compact-tile-' + viewport.width);
        qa.check(
          'craft-tile-size-' + viewport.width,
          tile.w >= 88 && tile.h >= 92 && tile.h <= 93,
          tile
        );
        const action = card.locator('..').locator('.craft-action');
        if (await action.count()) await whole(qa, action, 'craft-action-' + viewport.width, 44);
        await qa.checkpoint('craft-edge-' + viewport.width);
        const ingredient = page.getByRole('button', { name: /How to make/ }).first();
        if (await ingredient.count()) {
          await a(ingredient);
          await qa.checkpoint('craft-ingredient-' + viewport.width);
        }
        if (qa.touch) await a(page.locator('.catalog-popover:visible > header button').first());
        else await page.keyboard.press('Escape');
        const close = page.getByRole('button', { name: 'Close build menu', exact: true });
        await a(close);
        await qa.walk();
        const map = page.getByRole('button', { name: 'Open orbital atlas', exact: true });
        if (!(await map.isVisible()))
          await a(page.getByRole('button', { name: 'Open navigation', exact: true }));
        await a(map);
        await page.locator('.orbital-map[data-transitioning="false"]').waitFor();
        const water = page.locator('.orbital-map .water-settings'),
          waterTitle = water.locator('summary');
        qa.check(
          'planning-water-collapsed-' + viewport.width,
          (await water.getAttribute('open')) === null,
          {}
        );
        const risk = page.locator('.orbital-map .risk').first();
        qa.check(
          'risk-outside-details-' + viewport.width,
          await risk.evaluate((el) => !el.closest('details')),
          {}
        );
        await risk.scrollIntoViewIfNeeded();
        await whole(qa, risk, 'risk-visible-' + viewport.width);
        await qa.checkpoint('map-water-closed-' + viewport.width);
        await waterTitle.scrollIntoViewIfNeeded();
        await a(waterTitle);
        const slider = page.getByRole('slider', { name: /Planning level/ });
        await slider.scrollIntoViewIfNeeded();
        const old = Number(await slider.inputValue()),
          box = await slider.boundingBox();
        const x = box.x + 8 + ((box.width - 16) * old) / 512,
          y = box.y + box.height / 2;
        await qa.drag(x, y, (old > 256 ? -1 : 1) * Math.max(12, Math.min(30, box.width * 0.1)), 0);
        const next = Number(await slider.inputValue());
        expectedWater = next;
        qa.check('native-water-range-changed-' + viewport.width, next !== old, { old, next });
        qa.check(
          'water-immediate-' + viewport.width,
          (await waterTitle.innerText()).includes(String(next)),
          { old, next }
        );
        await qa.checkpoint('map-water-open-' + viewport.width);
        await a(page.getByRole('button', { name: 'Close atlas', exact: true }));
        if (!(await map.isVisible()))
          await a(page.getByRole('button', { name: 'Open navigation', exact: true }));
        await a(map);
        await page.locator('.orbital-map[data-transitioning="false"]').waitFor();
        qa.check(
          'water-retained-reopen-' + viewport.width,
          (await water.locator('summary').innerText()).includes(String(next)),
          {}
        );
        qa.log(
          'map-correct-diagnostics',
          await page
            .locator('.planet-canvas')
            .evaluate((el) => el.liveMapDiagnostics?.overview ?? null)
        );
        if (options.url) {
          const waitStarted = Date.now();
          qa.note(
            'Earlier map captures prove controls during transition; the public settled-map capture additionally requires the complete colour overview. Maximum60s, no quality/cache changes.'
          );
          await page.waitForFunction(
            () => {
              const d = document.querySelector('.planet-canvas')?.liveMapDiagnostics,
                o = d?.overview;
              return (
                !!d &&
                !d.initializing &&
                !!o &&
                !o.pending &&
                !o.stale &&
                !o.error &&
                o.coverage.native + o.coverage.overview > 0 &&
                o.retainedRGBAHeightBytes > 0 &&
                o.canvasCount >= 1
              );
            },
            null,
            { timeout: 60000 }
          );
          await page.waitForTimeout(200);
          await page.evaluate(
            () =>
              new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          );
          qa.log('settled-public-map-diagnostics', {
            waitMs: Date.now() - waitStarted,
            viewport,
            diagnostics: await page
              .locator('.planet-canvas')
              .evaluate((el) => el.liveMapDiagnostics),
          });
          await qa.checkpoint('settled-map-public-' + viewport.width);
        }
        await a(page.getByRole('button', { name: 'Close atlas', exact: true }));
        await qa.walk();
      }
      await settlePlayerSave(qa);
      const final = await qa.state();
      qa.check(
        'candidate-preserves-materials-and-orders',
        JSON.stringify(baseline.production) === JSON.stringify(final.production) &&
          JSON.stringify(baseline.inventory) === JSON.stringify(final.inventory),
        {}
      );
      qa.note(
        'Retained site under natural illumination; no forced clock/pose or new production. UI validation only, not a new performance/device claim.'
      );
    },
    async afterReload(qa, before, after) {
      await nativeReady(qa);
      if (options.url) await actualEntry(qa, 'final-public-entry-after-reload');
      after = await qa.state();
      qa.check(
        'candidate-full-production-reload',
        JSON.stringify(before.production) === JSON.stringify(after.production),
        {}
      );
      qa.check(
        'candidate-pack-reload',
        JSON.stringify(before.inventory) === JSON.stringify(after.inventory),
        {}
      );
      qa.check(
        'candidate-pose-reload',
        Math.hypot(
          before.geographicPlayer.x - after.geographicPlayer.x,
          before.geographicPlayer.z - after.geographicPlayer.z
        ) < 0.001,
        { before: before.geographicPlayer, after: after.geographicPlayer }
      );
      const { page, activate: a } = qa,
        map = page.getByRole('button', { name: 'Open orbital atlas', exact: true });
      if (!(await map.isVisible()))
        await a(page.getByRole('button', { name: 'Open navigation', exact: true }));
      await a(map);
      await page.locator('.orbital-map[data-transitioning="false"]').waitFor();
      qa.check(
        'water-setting-full-reload',
        (await page.locator('.water-settings summary').innerText()).includes(String(expectedWater)),
        { expectedWater }
      );
      await qa.checkpoint('candidate-map-reload');
      await a(page.getByRole('button', { name: 'Close atlas', exact: true }));
    },
  };
};

export function candidateProfiles(touch, options = {}) {
  if (!touch) return [{ width: 1280, height: 820 }];
  if (options['public-smoke'] === 'true') return [{ width: 390, height: 844 }];
  return [
    { width: 844, height: 390 },
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ];
}
