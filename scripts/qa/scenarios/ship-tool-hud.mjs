// Actual-game near-ship HUD acceptance, distinct from the automation campaign.
export default {
  mode: 'fixture',
  touch: true,
  timeout: 90000,
  hypothesis:
    'At 844×390 near the natural Pioneer, scanner/auger controls and ship buttons are separately reachable through normal dock scrolling.',
  location: { latitude: 16.875, longitude: -106.875 },
  layout: [],
  inventory: { scanner: 1, auger: 1 },
  equip: ['auger', 'scanner'],
  async run(qa) {
    const { page, activate, check, checkpoint } = qa;
    async function reveal(control) {
      for (let n = 0; n < 7; n++) {
        const p = await control.evaluate((el) => {
          const r = el.getBoundingClientRect();
          let top = 0,
            bottom = innerHeight,
            left = 0,
            right = innerWidth,
            owner;
          let boundary = el.closest('.gameplay-action-dock');
          for (let parent = el.parentElement; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent),
              box = parent.getBoundingClientRect();
            if (/auto|scroll|hidden/.test(style.overflowY)) {
              top = Math.max(top, box.top);
              bottom = Math.min(bottom, box.bottom);
              left = Math.max(left, box.left);
              right = Math.min(right, box.right);
            }
            if (
              !owner &&
              /auto|scroll/.test(style.overflowY) &&
              parent.scrollHeight > parent.clientHeight + 1
            )
              owner = parent;
            if (style.position === 'fixed') {
              boundary = parent;
              break;
            }
            if (parent === boundary) break;
          }
          const scrollOwner = owner ?? boundary,
            d = scrollOwner.getBoundingClientRect();
          let swipePoint = null;
          const direction = r.y < top ? -1 : 1;
          for (const candidate of scrollOwner.querySelectorAll(
            '.settings label,.ship-reading,p,.action-feedback,.settings > small'
          )) {
            const b = candidate.getBoundingClientRect(),
              visibleTop = Math.max(top, b.top),
              visibleBottom = Math.min(bottom, b.bottom);
            if (visibleBottom - visibleTop < 6) continue;
            const x = b.left + Math.min(14, b.width * 0.2),
              y = (visibleTop + visibleBottom) / 2,
              target = document.elementFromPoint(x, y);
            if (
              x >= left &&
              x <= right &&
              target?.closest('.gameplay-action-dock') &&
              !target.closest('button,input,select,textarea')
            ) {
              if (!swipePoint || (direction > 0 ? y > swipePoint.y : y < swipePoint.y))
                swipePoint = { x, y };
            }
          }
          return {
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
            top,
            bottom,
            inside: r.x >= left && r.right <= right && r.top >= top && r.bottom <= bottom,
            hit:
              document
                .elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
                ?.closest('button,input') === el,
            swipePoint,
            dock: {
              x: Math.max(left, d.x),
              y: Math.max(top, d.y),
              w: Math.min(right, d.right) - Math.max(left, d.x),
              h: Math.min(bottom, d.bottom) - Math.max(top, d.y),
            },
          };
        });
        qa.log('dock-control-measurement', p);
        if (p.inside && p.hit) return p;
        const direction = p.y < p.top ? -1 : 1,
          d = p.dock;
        qa.log('native-dock-swipe', { direction, attempt: n });
        if (!p.swipePoint)
          throw Error('No noninteractive visible dock scroll origin: ' + JSON.stringify(p));
        await qa.drag(p.swipePoint.x, p.swipePoint.y, 0, -direction * Math.min(100, d.h * 0.45));
        await page.waitForTimeout(150);
      }
      throw Error('Dock control remains clipped or covered');
    }
    const equip = async (id) => {
      const slot = await page.evaluate(
        (id) => window.__colonyStores().get('inventory').getItemById(id).position.index,
        id
      );
      await activate(
        page.locator('.hotbar-slot[data-inventory-index=' + JSON.stringify(String(slot)) + ']')
      );
      await page.waitForTimeout(120);
    };
    await page.waitForFunction(
      () => window.__colonyStores().get('personal-starship')?.nearby === true
    );
    const panel = page.locator('.ship-panel');
    await panel.waitFor({ state: 'visible' });
    await equip('scanner');
    const title = page.locator('.tool-title');
    await reveal(title);
    if ((await title.getAttribute('aria-expanded')) === 'false') await activate(title);
    const scan = page.locator('.tool-overlay').getByRole('button', { name: 'Scan', exact: true });
    await reveal(scan);
    await activate(scan);
    const scanned = await qa.waitFor(
      (s) => Object.keys(s.production.ore?.deposits ?? {}).length > 0,
      30000
    );
    check('actual-scan-beside-pioneer', true, scanned.production.ore);
    await checkpoint('scanner-open-scan');
    await equip('auger');
    await reveal(title);
    if ((await title.getAttribute('aria-expanded')) === 'false') await activate(title);
    const radius = page.getByRole('slider', { name: 'Dig radius', exact: true });
    await reveal(radius);
    const pack = JSON.stringify((await qa.state()).inventory);
    await activate(radius);
    check('radius-keeps-inventory', JSON.stringify((await qa.state()).inventory) === pack, {
      radius: await radius.inputValue(),
    });
    const geometry = await page.evaluate(() => {
      const t = document.querySelector('.tool-overlay').getBoundingClientRect(),
        s = document.querySelector('.ship-panel').getBoundingClientRect(),
        d = document.querySelector('.portrait-actions');
      return {
        overlap: t.left < s.right && s.left < t.right && t.top < s.bottom && s.top < t.bottom,
        horizontalOverflow: d.scrollWidth - d.clientWidth,
        tool: { x: t.x, y: t.y, w: t.width, h: t.height },
        ship: { x: s.x, y: s.y, w: s.width, h: s.height },
      };
    });
    check('no-tool-ship-overlap', !geometry.overlap && geometry.horizontalOverflow <= 1, geometry);
    await checkpoint('auger-open');
    const board = panel.getByRole('button', { name: 'Board ship', exact: true }),
      refuel = panel.getByRole('button', { name: /^Refuel/ });
    const b = await reveal(board),
      r = await reveal(refuel);
    check('ship-actions-reachable', b.w >= 44 && b.h >= 44 && r.w >= 44 && r.h >= 44, {
      board: b,
      refuel: r,
    });
    await activate(refuel);
    await page.waitForFunction(() => {
      const s = window.__colonyStores().get('personal-starship');
      return !s.busy && !!s.error;
    });
    check(
      'normal-unfunded-refuel-feedback',
      await panel.getByRole('alert').isVisible(),
      await panel.innerText()
    );
    await reveal(board);
    await checkpoint('ship-error-actions');
    qa.note(
      'Fixture equipment only; actual natural nearby ship, Scan, radius and refuel-error controls. No flight, fresh economy, physical-device or performance claim.'
    );
  },
  async afterReload(qa, before, after) {
    qa.check(
      'survey-preserved',
      JSON.stringify(before.production.ore) === JSON.stringify(after.production.ore),
      { before: before.production.ore, after: after.production.ore }
    );
    qa.check(
      'pack-preserved',
      JSON.stringify(before.inventory) === JSON.stringify(after.inventory),
      { before: before.inventory, after: after.inventory }
    );
  },
};
