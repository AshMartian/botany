import {
  actualEntry,
  nativeReady,
  settlePlayerSave,
  requireContinuation,
} from './conveyor-common.mjs';
async function visibleIn(locator, parent) {
  return locator.evaluate((el, selector) => {
    const r = el.getBoundingClientRect(),
      p = el.closest(selector).getBoundingClientRect();
    return r.top >= p.top && r.bottom <= p.bottom && r.left >= 0 && r.right <= innerWidth;
  }, parent);
}
async function swipe(qa, selector, direction) {
  const point = await qa.page.locator(selector).evaluate((root) => {
    const r = root.getBoundingClientRect(),
      nodes = [...root.querySelectorAll('p,header,h3,small,label')];
    const valid = (x, y) => {
      const el = document.elementFromPoint(x, y);
      return el && root.contains(el) && !el.closest('button,input,summary,select');
    };
    for (const el of nodes.reverse()) {
      const b = el.getBoundingClientRect(),
        x = Math.max(r.left + 10, Math.min(r.right - 10, b.left + b.width / 2)),
        y = Math.min(r.bottom - 10, b.bottom - 5);
      if (y > r.top + 10 && valid(x, y))
        return { x, y, distance: Math.min(110, Math.max(30, r.height * 0.65)) };
    }
    for (let y = r.bottom - 12; y > r.top + 12; y -= 8)
      for (let x = r.left + 12; x < r.right - 12; x += 16)
        if (valid(x, y)) return { x, y, distance: Math.min(110, Math.max(30, r.height * 0.65)) };
    return null;
  });
  qa.check('native-scroll-origin-clear', !!point, { selector, direction, point });
  const before = await qa.page.locator(selector).evaluate((el) => el.scrollTop);
  await qa.drag(point.x, point.y, 0, direction * point.distance);
  await qa.page.waitForTimeout(250);
  qa.log('native-scroll-observed', {
    selector,
    before,
    after: await qa.page.locator(selector).evaluate((el) => el.scrollTop),
    point,
  });
}
export default (options) => {
  requireContinuation(options);
  return {
    mode: 'fixture',
    touch: options.touch === 'true',
    timeout: 240000,
    hypothesis:
      'Native compact guide/inspector scrolling reaches machine instructions, prerequisites and final gas port without losing context, paying or changing retained work.',
    async run(qa) {
      const { page, activate: a } = qa;
      await nativeReady(qa);
      if (options.url) await actualEntry(qa, 'reachability-public-entry-before');
      await page.setViewportSize(
        options.touch === 'true' ? { width: 320, height: 568 } : { width: 1280, height: 820 }
      );
      let swipeCount = 0;
      const log = qa.log;
      qa.log = (action, detail) => {
        if (action === 'native-scroll-observed') swipeCount++;
        log(action, detail);
      };
      const initial = await qa.state(),
        ui = await qa.world();
      if (options['gas-only'] !== 'true') {
        await a(ui.getByRole('button', { name: 'Structures', exact: true }));
        await page
          .getByRole('searchbox', { name: 'Search structures', exact: true })
          .fill('Atmospheric Exchange');
        await a(page.getByRole('button', { name: 'Atmospheric Exchange', exact: true }));
        await a(page.getByRole('button', { name: 'How to make Exchange Membrane', exact: true }));
        const guide = page.getByTestId('resource-recipe-guide'),
          membraneQty = await guide.getByRole('spinbutton').inputValue();
        await a(guide.getByRole('button', { name: 'How to make Fiber Roll', exact: true }));
        const fiberQty = await guide.getByRole('spinbutton').inputValue(),
          note = guide.locator('[role=note]'),
          scroller = '.catalog-popover:visible .catalog-popover-body';
        for (let n = 0; n < 12 && !(await visibleIn(note, '.catalog-popover-body')); n++)
          await swipe(qa, scroller, -1);
        qa.check('compact-machine-note-reachable', await visibleIn(note, '.catalog-popover-body'), {
          text: await note.innerText(),
        });
        await qa.checkpoint('compact-replicator-buffer-note');
        const ingredient = guide.getByRole('button', { name: 'How to make Water', exact: true });
        for (let n = 0; n < 12 && !(await visibleIn(ingredient, '.catalog-popover-body')); n++)
          await swipe(qa, scroller, -1);
        qa.check(
          'compact-prerequisite-reachable',
          await visibleIn(ingredient, '.catalog-popover-body'),
          {}
        );
        await qa.checkpoint('compact-machine-prerequisites');
        const back = guide.getByRole('button', { name: 'Back to Exchange Membrane', exact: true });
        for (let n = 0; n < 15 && !(await visibleIn(back, '.catalog-popover-body')); n++)
          await swipe(qa, scroller, 1);
        qa.check(
          'compact-fiber-quantity-retained',
          (await guide.getByRole('spinbutton').inputValue()) === fiberQty,
          { fiberQty }
        );
        await a(back);
        qa.check(
          'compact-parent-context-and-quantity',
          (await guide.getByRole('spinbutton').inputValue()) === membraneQty &&
            (await guide
              .getByRole('heading', { name: 'Exchange Membrane', exact: true })
              .isVisible()),
          { membraneQty }
        );
        await qa.checkpoint('compact-guide-back-retained');
        if (options['reading-layout'] === 'true') {
          const geometry = await page.locator('.catalog-popover:visible').evaluate((el) => {
            const r = el.getBoundingClientRect(),
              m = document.querySelector('[data-testid=structure-market]').getBoundingClientRect();
            return {
              x: r.x,
              y: r.y,
              w: r.width,
              h: r.height,
              right: r.right,
              marketLeft: m.left,
              placement: el.dataset.placement,
              inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
            };
          });
          qa.check('reading-panel-contained', geometry.inside, geometry);
          if (!qa.touch)
            qa.check(
              'desktop-reading-dock-left',
              geometry.right <= geometry.marketLeft + 1,
              geometry
            );
          qa.check('reading-reduced-native-swipes', swipeCount <= 6, {
            actual: swipeCount,
            oldCompactDownUp: 14,
            bound: 6,
          });
        }
        await a(page.locator('.catalog-popover:visible > header button'));
        if (options['reading-layout'] === 'true') {
          await qa.tool('Craft');
          const card = page.locator('.craft-catalog .recipe-select').last();
          await a(card);
          const art = await card.evaluate((el) => {
            const r = el.getBoundingClientRect(),
              actions = [...el.parentElement.children].filter(
                (c) =>
                  c !== el && c.tagName === 'BUTTON' && getComputedStyle(c).visibility !== 'hidden'
              );
            const bottom = Math.min(r.bottom, ...actions.map((c) => c.getBoundingClientRect().top)),
              h = bottom - r.top,
              cx = r.x + r.width / 2,
              cy = r.y + h / 2;
            return {
              h,
              clear44:
                h >= 44 &&
                [-21.5, 0, 21.5].every((dx) =>
                  [-21.5, 0, 21.5].every(
                    (dy) => document.elementFromPoint(cx + dx, cy + dy)?.closest('button') === el
                  )
                ),
            };
          });
          qa.check('ordinary-craft-center-and-clear44', art.clear44, art);
          const action = card.locator('..').locator('.craft-action');
          const box = await action.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return {
              w: r.width,
              h: r.height,
              inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
              hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
            };
          });
          qa.check(
            'ordinary-craft-action44',
            box.w >= 44 && box.h >= 44 && box.inside && box.hit,
            box
          );
          const popup = await page.locator('.catalog-popover:visible').evaluate((el) => {
            const r = el.getBoundingClientRect(),
              c = document.querySelector('.craft-catalog').getBoundingClientRect();
            return { right: r.right, catalogLeft: c.left, placement: el.dataset.placement };
          });
          if (!qa.touch)
            qa.check(
              'desktop-ordinary-popover-dock-left',
              popup.right <= popup.catalogLeft + 1,
              popup
            );
          await qa.checkpoint('ordinary-craft-preserved');
          if (options['wide-invariance'] === 'true') {
            await page.setViewportSize({ width: 1280, height: 820 });
            await page.waitForTimeout(400);
            const wide = await page.locator('.catalog-popover:visible').evaluate((el) => {
              const r = el.getBoundingClientRect(),
                c = document.querySelector('.craft-catalog').getBoundingClientRect();
              return {
                right: r.right,
                catalogLeft: c.left,
                placement: el.dataset.placement,
                inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
              };
            });
            qa.check(
              'wide-ordinary-dock-left-retained',
              wide.inside && wide.right <= wide.catalogLeft + 1,
              wide
            );
            qa.log('wide-touch-context-scope', {
              viewport: page.viewportSize(),
              hasTouch: true,
              claim: 'Responsive geometry only, not new desktop-pointer proof',
            });
            await qa.checkpoint('ordinary-craft-wide-dock-left');
          }

          await a(page.locator('.catalog-popover:visible > header button'));
          await a(page.getByRole('button', { name: 'Close build menu', exact: true }));
          await qa.walk();
          await settlePlayerSave(qa);
          const final = await qa.state();
          qa.check(
            'reading-layout-no-material-order-changes',
            JSON.stringify(initial.production) === JSON.stringify(final.production) &&
              JSON.stringify(initial.inventory) === JSON.stringify(final.inventory),
            {}
          );
          return;
        }
      }
      await a(ui.getByRole('button', { name: 'Manage', exact: true }));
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
      qa.log('compact-normal-flow-inspector-entry', { id: qa.aliases.processor });
      const panel = page.getByTestId('building-inspector');
      await panel.waitFor();
      await a(panel.getByRole('tab', { name: 'Connections', exact: true }));
      const gas = panel.locator('.gas-ports');
      if (!(await gas.getAttribute('open'))) await a(gas.locator('summary'));
      const methane = panel.getByRole('button', { name: 'Methane pipe out', exact: true });
      for (let n = 0; n < 12 && !(await visibleIn(methane, '.inspector-content')); n++)
        await swipe(qa, '.inspector-content', -1);
      const box = await methane.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return {
          w: r.width,
          h: r.height,
          inside: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth,
          hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
        };
      });
      qa.check(
        'compact-final-gas-port-reachable44',
        box.w >= 44 && box.h >= 44 && box.inside && box.hit,
        box
      );
      await qa.checkpoint('compact-methane-port-reached');
      await a(methane);
      await a(ui.getByTestId('connection-back'));
      await panel.waitFor();
      qa.check(
        'compact-gas-back-same-building',
        await page.evaluate(
          (id) => window.__colonyStores().get('building-inspector').activeId === id,
          qa.aliases.processor
        ),
        {}
      );
      await qa.checkpoint('compact-methane-back-same-inspector');
      await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
      await qa.walk();
      await settlePlayerSave(qa);
      const final = await qa.state();
      qa.check(
        'compact-scroll-no-material-order-changes',
        JSON.stringify(initial.production) === JSON.stringify(final.production) &&
          JSON.stringify(initial.inventory) === JSON.stringify(final.inventory),
        {}
      );
    },
    async afterReload(qa, before, after) {
      await nativeReady(qa);
      if (options.url) await actualEntry(qa, 'reachability-public-entry-after-reload');
      after = await qa.state();
      qa.check(
        'compact-proof-exact-production-pack-reload',
        JSON.stringify(before.production) === JSON.stringify(after.production) &&
          JSON.stringify(before.inventory) === JSON.stringify(after.inventory),
        {}
      );
      qa.check(
        'compact-proof-pose-reload',
        Math.hypot(
          before.geographicPlayer.x - after.geographicPlayer.x,
          before.geographicPlayer.z - after.geographicPlayer.z
        ) < 0.001,
        {}
      );
    },
  };
};
