import { test, expect, type Locator } from '@playwright/test';
import { captureUi } from './helpers/uiAudit';
import { writeFile } from 'node:fs/promises';

test('shared ship dock preserves tool settings and scroll access', async ({ page }, info) => {
  const touch = !!info.project.use.hasTouch;
  await page.goto(
    '/tests/fixtures/tool-overlay-layering.html?ship=1&touch=' + (touch ? '1' : '0'),
    { waitUntil: 'domcontentloaded', timeout: 180000 }
  );
  const dock = page.getByRole('group', { name: 'Tools and target actions', exact: true });
  const ship = page.getByRole('region', { name: 'Pioneer shuttle', exact: true });
  const title = page.locator('.tool-title');
  const activate = (target: Locator) => (touch ? target.tap() : target.click());
  const records: unknown[] = [];
  async function scroll(delta: number) {
    const beforeScroll = await dock.evaluate((el) => el.scrollTop);
    const b = await dock.boundingBox();
    if (!b) throw Error('Missing instrument dock');
    const safe = await dock.evaluate((el, delta) => {
      const frame = el.getBoundingClientRect();
      const choices: { x: number; y: number }[] = [];
      for (const node of el.querySelectorAll('.settings label,.ship-reading,p,.action-feedback')) {
        const r = node.getBoundingClientRect(),
          x = r.left + Math.min(14, r.width / 4),
          y = (Math.max(r.top, frame.top + 8) + Math.min(r.bottom, frame.bottom - 8)) / 2;
        const hit = document.elementFromPoint(x, y);
        if (
          y > frame.top + 8 &&
          y < frame.bottom - 8 &&
          hit &&
          (node === hit || node.contains(hit)) &&
          !hit.closest('button,input,summary')
        )
          choices.push({ x, y });
      }
      return choices.sort((a, b) => (delta > 0 ? b.y - a.y : a.y - b.y))[0] ?? null;
    }, delta);
    const x = safe?.x ?? b.x + b.width / 2;
    if (touch) {
      const cdp = await page.context().newCDPSession(page);
      const from = safe?.y ?? (delta > 0 ? b.y + b.height - 12 : b.y + 12);
      const to = Math.max(b.y + 6, Math.min(b.y + b.height - 6, from - Math.sign(delta) * 120));
      try {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y: from, id: 1 }],
        });
        for (let i = 1; i <= 8; i++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x, y: from + ((to - from) * i) / 8, id: 1 }],
          });
          await page.waitForTimeout(20);
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } finally {
        await cdp.detach();
      }
    } else {
      await page.mouse.move(x, b.y + b.height / 2);
      await page.mouse.wheel(0, delta);
    }
    await page.waitForTimeout(200);
    records.push({
      scroll: delta,
      safe,
      beforeScroll,
      afterScroll: await dock.evaluate((el) => el.scrollTop),
    });
  }
  async function geometry(target: Locator) {
    return target.evaluate((el) => {
      const r = el.getBoundingClientRect(),
        dock = document.querySelector('.gameplay-action-dock')!.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        text: el.getAttribute('aria-label') || el.textContent?.trim(),
        x: r.x,
        y: r.y,
        w: r.width,
        h: r.height,
        visible:
          r.width > 0 &&
          r.height > 0 &&
          r.x >= 0 &&
          r.y >= 0 &&
          r.right <= innerWidth &&
          r.bottom <= innerHeight &&
          r.top >= dock.top &&
          r.bottom <= dock.bottom,
        hit: el === hit || el.contains(hit),
      };
    });
  }
  async function reachable(target: Locator, direction = 1) {
    for (let i = 0; i < 8; i++) {
      const g = await geometry(target);
      if (g.visible && g.hit) {
        records.push(g);
        return g;
      }
      await scroll(direction * 150);
    }
    const g = await geometry(target);
    records.push(g);
    await writeFile(
      info.outputPath('failed-geometry.json'),
      JSON.stringify(
        {
          g,
          records,
          containers: await dock.evaluate((el) =>
            [el, ...el.querySelectorAll('.tool-overlay,.settings,.ship-panel')].map((node) => ({
              className: node.className,
              height: node.clientHeight,
              scrollHeight: node.scrollHeight,
              overflow: getComputedStyle(node).overflowY,
              flex: getComputedStyle(node).flex,
            }))
          ),
        },
        null,
        2
      )
    );
    expect(g.visible && g.hit).toBe(true);
    return g;
  }
  await expect(ship).toBeVisible({ timeout: 60000 });
  expect(
    await ship.evaluate((el) => el.parentElement?.classList.contains('gameplay-action-dock'))
  ).toBe(true);
  await reachable(title, -1);
  if ((await title.getAttribute('aria-expanded')) === 'false') await activate(title);
  const radius = page.getByRole('slider', { name: 'Dig radius', exact: true });
  await reachable(radius, -1);
  const before = await radius.inputValue();
  await activate(radius);
  expect(await radius.inputValue()).not.toBe(before);
  await captureUi(page, info, 'auger-and-ship.png');
  for (const name of ['Board ship', /^Refuel/]) {
    const button = ship.getByRole('button', { name });
    const g = await reachable(button);
    expect(g.w).toBeGreaterThanOrEqual(44);
    expect(g.h).toBeGreaterThanOrEqual(44);
    await button.focus();
    await expect(button).toBeFocused();
  }
  await captureUi(page, info, 'ship-actions-reachable.png');
  await page.evaluate(() => (window as any).overlayFixture.ship(true));
  const watch = ship.getByRole('button', { name: 'Return to robot', exact: true });
  await expect(title).not.toBeVisible();
  for (const button of [watch, ship.getByRole('button', { name: 'Camera: Chase', exact: true })]) {
    const g = await reachable(button);
    expect(g.w).toBeGreaterThanOrEqual(44);
    expect(g.h).toBeGreaterThanOrEqual(44);
  }
  await expect(ship.getByRole('alert')).toContainText('Methane');
  await reachable(ship.getByRole('alert'));
  expect(await ship.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await captureUi(page, info, 'ship-busy-error.png');
  await page.evaluate(async () => {
    await (window as any).overlayFixture.ship(false);
    await (window as any).overlayFixture.tool('scanner');
  });
  await scroll(-500);
  await reachable(title, -1);
  if ((await title.getAttribute('aria-expanded')) === 'false') await activate(title);
  await expect(title).toHaveAttribute('aria-expanded', 'true');
  await captureUi(page, info, 'scanner-and-ship.png');
  expect(await dock.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await writeFile(
    info.outputPath('reachability.json'),
    JSON.stringify(
      {
        touch,
        records,
        scope: 'Rendered component fixture; no colony, flight or refuelling success claim',
      },
      null,
      2
    )
  );
});
