import { test, expect } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { writeFileSync } from 'node:fs';
test('feedback stays inside its action row and below tool settings', async ({ page }, info) => {
  await page.goto(
    '/tests/fixtures/tool-overlay-layering.html?touch=' + (info.project.use.hasTouch ? '1' : '0')
  );
  const tool = page.getByRole('complementary', { name: 'Tool settings' }),
    row = page.getByRole('group', { name: 'Target actions', exact: true });
  await expect(tool).toBeVisible();
  const title = tool.locator('.tool-title');
  if ((await title.getAttribute('aria-expanded')) === 'false') {
    if (info.project.use.hasTouch) await title.tap();
    else await title.click();
  }
  await expect(tool.getByRole('slider', { name: 'Dig radius' })).toBeVisible();
  await expect(row).toBeVisible();
  const measure = async () =>
    page.evaluate(() => {
      const get = (q: string) => {
        const e = document.querySelector(q) as HTMLElement,
          r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, position: getComputedStyle(e).position };
      };
      return {
        tool: get('.tool-overlay'),
        row: get('.crosshair-tooltip'),
        button: get('.tooltip-content'),
        feedback: get('.action-feedback'),
      };
    });
  const bounds = await measure();
  console.log(
    JSON.stringify({
      ...bounds,
      fixtureTouch: await page.evaluate(() => ({
        maxTouchPoints: navigator.maxTouchPoints,
        mode: new URLSearchParams(location.search).get('touch'),
      })),
    })
  );
  expect(bounds.row.y).toBeGreaterThanOrEqual(bounds.tool.y + bounds.tool.h);
  expect(bounds.feedback.y).toBeGreaterThanOrEqual(bounds.button.y);
  expect(bounds.feedback.y + bounds.feedback.h).toBeLessThanOrEqual(
    bounds.button.y + bounds.button.h + 1
  );
  await page.screenshot({ path: info.outputPath('cooldown.png') });
  await page.evaluate(() => (window as any).overlayFixture.mode('blocked'));
  await expect(row).toContainText('Terrain blocked');
  await page.screenshot({ path: info.outputPath('blocked.png') });
});

test('actual game preserves radius and unobscured controls through cooldown and blockers', async ({
  page,
}, info) => {
  test.setTimeout(150000);
  await page.goto('/?quality=low');
  const play = page.locator('.play .button').first();
  if (info.project.use.hasTouch) await play.tap();
  else await play.click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.waitForFunction(
    () =>
      (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get(
        'production'
      )?.ready
  );
  await page.evaluate(async () => {
    const w = window as any,
      stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
        ._s;
    const inv = stores.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('auger'));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('auger').stackId);
    const action = {
      key: 'F',
      text: 'Bore',
      icon: 'auger',
      disabled: true,
      priority: 1000,
      cooldown: { durationMs: 60000, readyAt: Date.now() + 30000, pending: false },
    };
    const bench = w.__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', 5, 5);
    const tower = w.__GAME_DEBUG__.placeBuildingNearPlayer('residential_tower_01', 12, 12);
    const second = w.__GAME_DEBUG__.placeBuildingNearPlayer('replicator_01', -5, 5);
    const productionPath = '/src/models/machines/Production.ts',
      floorPath = '/src/models/building/FloorPlan.ts';
    const { unitFor } = await import(productionPath);
    const { presetPlan } = await import(floorPath);
    const production = stores.get('production'),
      buildings = stores.get('building');
    if (!(await production.configureProcessor(bench, 'craft_wire', 4)))
      throw Error('Processor fixture configuration failed');
    Object.assign(unitFor(production.data, bench), { progress: 0.2, stock: { iron: 8 } });
    if (!(await production.configureProcessor(second, 'craft_wire', 4)))
      throw Error('Second fixture configuration failed');
    Object.assign(unitFor(production.data, second), { progress: 0.2, stock: { iron: 8 } });
    buildings.placedBuildings.find((b: any) => b.id === tower).floorPlan = presetPlan();
    w.overlayGame = {
      stores,
      action,
      bench,
      tower,
      second,
      mode: 'cooldown',
      pack: JSON.stringify(inv.items),
    };
    w.overlayGame.observer = w.scene.onBeforeRenderObservable.add(() => {
      const mode = w.overlayGame.mode,
        machine = ['machine', 'indicator', 'other', 'residence'].includes(mode);
      const target = mode === 'residence' ? tower : mode === 'other' ? second : bench;
      const mesh = w.scene.meshes.find((m: any) => m.metadata?.buildingId === target);
      mesh?.computeWorldMatrix(true);
      const point = mesh?.getAbsolutePosition().clone();
      if (machine && point) {
        point.y += 1;
        const view = point.clone();
        view.x += w.overlayGame.pan ?? 0;
        w.camera.babylonCamera.setTarget(view);
      }
      stores
        .get('machineGlance')
        .aim(
          machine ? target : '',
          machine,
          mode === 'indicator' || mode === 'other',
          false,
          undefined,
          machine ? point : undefined
        );
      stores.get('player').publishInteractions([
        machine
          ? { key: 'F', text: 'Open build menu', icon: 'console', priority: 1000 }
          : mode === 'blocked'
            ? {
                key: 'F',
                text: 'Terrain blocked',
                detail: 'Move clear of the structure',
                icon: 'terrain',
                disabled: true,
                priority: 1000,
              }
            : action,
      ]);
    });
  });
  await page.waitForFunction(() => {
    const w = window as any;
    return [w.overlayGame.bench, w.overlayGame.tower, w.overlayGame.second].every((id) =>
      w.scene.meshes.some(
        (m: any) => m.metadata?.buildingId === id && m.getTotalVertices() > 0 && m.isVisible
      )
    );
  });
  const tool = page.getByRole('complementary', { name: 'Tool settings' }),
    title = tool.locator('.tool-title'),
    row = page.getByRole('group', { name: 'Target actions', exact: true });
  await page.evaluate(() => {
    const w = window as any;
    w.overlayInputs = [];
    for (const type of [
      'pointerdown',
      'pointerup',
      'pointercancel',
      'lostpointercapture',
      'click',
    ]) {
      window.addEventListener(
        type,
        (e: any) => {
          if (e.target?.closest?.('.tool-title, .tool-overlay input'))
            w.overlayInputs.push({
              type,
              detail: e.detail,
              pointerType: e.pointerType,
              expanded: e.target.closest('.tool-title')?.getAttribute('aria-expanded'),
              trusted: e.isTrusted,
              x: e.clientX,
              y: e.clientY,
            });
        },
        true
      );
    }
  });
  const counts = await countUiClicks(page);
  const keyboardUnlock = await page.evaluate(() => !!document.pointerLockElement);
  if (keyboardUnlock) {
    await page.keyboard.press('q');
    await expect(title).toHaveAttribute('aria-expanded', 'true');
  }
  const touch = !!info.project.use.hasTouch;
  const toggleTool = () => (touch ? title.tap() : title.click());
  const openedTool = (await title.getAttribute('aria-expanded')) === 'false';
  if (openedTool) await toggleTool();
  const radius = tool.getByRole('slider', { name: 'Dig radius' });
  writeFileSync(
    info.outputPath('tool-inputs.json'),
    JSON.stringify(
      await page.evaluate(() => ({
        inputs: (window as any).overlayInputs,
        expanded: document.querySelector('.tool-title')?.getAttribute('aria-expanded'),
      })),
      null,
      2
    )
  );
  await expect(radius).toBeVisible();
  if (touch) await radius.tap({ position: { x: 55, y: 18 } });
  else await radius.click({ position: { x: 55, y: 18 } });
  const chosen = await radius.inputValue();
  await expect(tool.locator('output')).toContainText(Number(chosen).toFixed(2));
  for (const mode of ['cooldown', 'blocked']) {
    await page.evaluate((mode) => ((window as any).overlayGame.mode = mode), mode);
    await expect(row).toContainText(mode === 'blocked' ? 'Terrain blocked' : 'Bore');
    const bounds = await page.evaluate(() => {
      const tool = document.querySelector('.tool-overlay')!.getBoundingClientRect(),
        row = document.querySelector('.crosshair-tooltip')!.getBoundingClientRect(),
        slider = document.querySelector('.tool-overlay input')!.getBoundingClientRect();
      const hit = document.elementFromPoint(
        slider.x + slider.width / 2,
        slider.y + slider.height / 2
      );
      return {
        tool: { x: tool.x, y: tool.y, w: tool.width, h: tool.height },
        row: { x: row.x, y: row.y, w: row.width, h: row.height },
        sliderClear: hit === document.querySelector('.tool-overlay input'),
      };
    });
    expect(bounds.row.y).toBeGreaterThanOrEqual(bounds.tool.y + bounds.tool.h);
    expect(bounds.sliderClear).toBe(true);
    expect(bounds.row.y + bounds.row.h).toBeLessThanOrEqual(page.viewportSize()!.height);
    await page.screenshot({ path: info.outputPath('game-' + mode + '.png') });
  }
  const machineBounds = [];
  let scrolls = 0;
  for (const mode of ['machine', 'indicator', 'residence']) {
    await page.evaluate((mode) => {
      const f = (window as any).overlayGame;
      f.mode = mode;
      if (mode === 'indicator') {
        f.notice = f.stores
          .get('notifications')
          .notify('info', 'Supply update', 'Keep the machine reading clear');
      }
    }, mode);
    const floating = page.getByTestId(
      mode === 'residence' ? 'tower-destination' : 'machine-glance'
    );
    await expect(floating).toBeVisible();
    await expect
      .poll(async () =>
        floating.evaluate((el) => {
          const r = el.getBoundingClientRect(),
            t = document.querySelector('.tool-overlay')!.getBoundingClientRect();
          return (
            !el.closest('.gameplay-action-dock') &&
            r.x >= 0 &&
            r.y >= 0 &&
            r.right <= innerWidth &&
            r.bottom <= innerHeight &&
            !(r.left < t.right && t.left < r.right && r.top < t.bottom && t.top < r.bottom)
          );
        })
      )
      .toBe(true);
    expect(
      await page.evaluate(() => (window as any).overlayGame.stores.get('machineGlance').focus)
    ).toBeTruthy();
    const anchor = await page.evaluate(() => {
      const w = window as any,
        p = w.overlayGame.stores.get('machineGlance').focus;
      const camera = w.camera.babylonCamera;
      const focus = camera.getForwardRay(1).origin.clone();
      focus.copyFromFloats(p.x, p.y, p.z);
      const M = camera.getViewMatrix().constructor;
      const V = focus.constructor;
      const rect = document.querySelector('#canvas')!.getBoundingClientRect();
      const q = V.Project(
        focus,
        M.Identity(),
        camera.getTransformationMatrix(),
        camera.viewport.toGlobal(rect.width, rect.height)
      );
      const line = document.querySelector('.machine-reading-leader line')!;
      return {
        expected: { x: q.x + rect.x, y: q.y + rect.y },
        actual: { x: Number(line.getAttribute('x1')), y: Number(line.getAttribute('y1')) },
      };
    });
    expect(anchor.actual.x).toBeCloseTo(anchor.expected.x, 0);
    expect(anchor.actual.y).toBeCloseTo(anchor.expected.y, 0);
    await expect
      .poll(() =>
        floating.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return [...document.querySelectorAll('.game-notices article')].every((n) => {
            const t = n.getBoundingClientRect();
            return !(r.left < t.right && t.left < r.right && r.top < t.bottom && t.top < r.bottom);
          });
        })
      )
      .toBe(true);
    const bounds = await floating.boundingBox();
    machineBounds.push({ mode, bounds, anchor });
    await expect(radius).toHaveValue(chosen);
    expect(
      await radius.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
      })
    ).toBe(true);
    await captureUi(page, info, 'game-' + mode + '.png');
    if (mode === 'indicator' && touch && page.viewportSize()!.height <= 540) {
      const xp = page.getByTestId('xp-bar');
      const jump = page.getByRole('button', { name: 'Jump', exact: true });
      const move = page.locator('#controller_box_move');
      const track = await xp.getByRole('progressbar').boundingBox();
      expect(track?.width).toBe(page.viewportSize()!.width);
      const bar = (await xp.boundingBox())!;
      expect(bar.height).toBeGreaterThanOrEqual(44);
      const stick = (await move.boundingBox())!;
      expect(stick.x + stick.width).toBeLessThanOrEqual(bar.x);
      expect(bar.x + bar.width).toBeLessThanOrEqual((await jump.boundingBox())!.x);
      await jump.tap({ trial: true });
      await xp.tap({ trial: true });
    }
    if (mode === 'indicator' && page.viewportSize()?.width === 320) {
      await expect(floating).toContainText('None in pack');
      await expect(floating.locator('.stats')).toBeHidden();
      await floating.getByRole('button', { name: 'Show details' }).tap();
      await expect(floating.locator('.stats')).toBeVisible();
      // Wait for the expanded panel to move into its final position before starting a swipe.
      await floating.getByRole('button', { name: 'Hide details' }).tap({ trial: true });
      const box = await floating.boundingBox();
      if (!box) throw Error('Missing compact reading');
      const cdp = await page.context().newCDPSession(page);
      const finger = { x: box.x + box.width / 2, y: box.y + box.height - 24, id: 1 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
      for (let i = 1; i <= 8; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ ...finger, y: finger.y - i * 20 }],
        });
        await page.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
      scrolls++;
      await expect.poll(() => floating.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      await expect
        .poll(() =>
          floating.evaluate((el) => {
            const card = el.getBoundingClientRect();
            const last = el.querySelector('.stats div:last-child')?.getBoundingClientRect();
            const header = el.querySelector('header')!.getBoundingClientRect();
            return !!last && last.top >= Math.max(card.top, header.bottom) && last.bottom <= card.bottom + 1;
          })
        )
        .toBe(true);
      await expect(radius).toHaveValue(chosen);
      await expect(floating.getByRole('button', { name: 'Hide details' })).toBeInViewport();
      await captureUi(page, info, 'game-indicator-scrolled.png');
      const previousScroll = await floating.evaluate((el) => el.scrollTop);
      await page.waitForTimeout(200);
      expect(await floating.evaluate((el) => el.scrollTop)).toBe(previousScroll);
      const previousHeader = await floating.locator('header').innerText();
      await page.evaluate(() => ((window as any).overlayGame.mode = 'other'));
      await expect
        .poll(() =>
          page.evaluate(() => {
            const f = (window as any).overlayGame;
            return f.stores.get('machineGlance').target === f.second;
          })
        )
        .toBe(true);
      await expect(floating.locator('header')).not.toHaveText(previousHeader);
      await expect(floating.locator('.stats')).toBeHidden();
      await expect.poll(() => floating.evaluate((el) => el.scrollTop)).toBe(0);
      await captureUi(page, info, 'game-next-target.png');
    }
  }
  await page.evaluate(() => {
    const f = (window as any).overlayGame;
    f.mode = 'machine';
    f.pan = 0.4;
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const x = Number(
          document.querySelector('.machine-reading-leader line')?.getAttribute('x1')
        );
        return Math.abs(x - innerWidth / 2);
      })
    )
    .toBeGreaterThan(2);
  await captureUi(page, info, 'game-anchor-pan.png');
  await page.evaluate(() => ((window as any).overlayGame.mode = 'cooldown'));
  await toggleTool();
  await expect(radius).toBeHidden();
  await toggleTool();
  await expect(radius).toHaveValue(chosen);
  expect(
    await page.evaluate(() => {
      const f = (window as any).overlayGame;
      return JSON.stringify(f.stores.get('inventory').items) === f.pack;
    })
  ).toBe(true);
  const clicks = await counts.count();
  await counts.stop();
  writeFileSync(
    info.outputPath('actions.json'),
    JSON.stringify(
      {
        clicks,
        keyboardUnlock,
        openedTool,
        trustedTouchReleases: await page.evaluate(
          () =>
            (window as any).overlayInputs.filter(
              (e: any) => e.type === 'pointerup' && e.pointerType === 'touch' && e.trusted
            ).length
        ),
        scrolls,
        setting: chosen,
        machineBounds,
        setup: 'Owned auger and machine fixture; no mining or paid construction claimed',
        path: 'Open if collapsed → adjust radius → collapse → reopen; no added controls or Save',
      },
      null,
      2
    )
  );
  await page.evaluate(() => {
    const w = window as any;
    w.scene.onBeforeRenderObservable.remove(w.overlayGame.observer);
    w.overlayGame.stores.get('machineGlance').aim();
  });
});

test('machine readings float beside the target outside the tool dock', async ({ page }, info) => {
  await page.goto(
    '/tests/fixtures/tool-overlay-layering.html?touch=' + (info.project.use.hasTouch ? '1' : '0')
  );
  const tool = page.getByRole('complementary', { name: 'Tool settings' });
  await expect(tool).toBeVisible();
  const title = tool.locator('.tool-title');
  if ((await title.getAttribute('aria-expanded')) === 'false') {
    if (info.project.use.hasTouch) await title.tap();
    else await title.click();
  }
  await page.evaluate(() => (window as any).overlayFixture.mode('machine'));
  const glance = page.getByTestId('machine-glance');
  await expect(glance).toBeVisible();
  await page.screenshot({ path: info.outputPath('machine-with-auger.png') });
  const bounds = await page.evaluate(() => {
    const get = (q: string) => {
      const r = document.querySelector(q)!.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    };
    return {
      tool: get('.tool-overlay'),
      glance: get('.glance'),
      dock: get('.gameplay-action-dock'),
    };
  });
  console.log('machine', JSON.stringify(bounds));
  expect(await glance.evaluate((el) => el.closest('.gameplay-action-dock'))).toBeNull();
  const overlap =
    Math.max(
      0,
      Math.min(bounds.glance.x + bounds.glance.w, bounds.tool.x + bounds.tool.w) -
        Math.max(bounds.glance.x, bounds.tool.x)
    ) *
    Math.max(
      0,
      Math.min(bounds.glance.y + bounds.glance.h, bounds.tool.y + bounds.tool.h) -
        Math.max(bounds.glance.y, bounds.tool.y)
    );
  expect(overlap).toBe(0);
  expect(bounds.glance.x).toBeGreaterThanOrEqual(0);
  expect(bounds.glance.y).toBeGreaterThanOrEqual(0);
  expect(bounds.glance.x + bounds.glance.w).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(bounds.glance.y + bounds.glance.h).toBeLessThanOrEqual(page.viewportSize()!.height);
  writeFileSync(info.outputPath('machine-bounds.json'), JSON.stringify(bounds, null, 2));
});
