import { expect } from '@playwright/test';
import path from 'node:path';
import { uiAuditHelper } from '../ui-audit-helper.mjs';

export default {
  mode: 'fixture',
  touch: true,
  terrain: 'flat',
  reducedMotion: true,
  timeout: 360000,
  hypothesis:
    'Build guides and optional snapping remain readable on touch screens; settings persist, fresh placements snap, and history restores exact off-grid poses without duplicate costs.',
  location: { latitude: 16.875, longitude: -106.875 },
  inventory: { regolith: 128, iron: 64, wire: 32, concrete: 64, power_core: 8 },
  layout: [{ name: 'existing', blueprint: 'terrain_pad_01', x: -8.4, z: -8.2 }],
  async run(q) {
    const { page, activate: tap } = q;
    const world = await q.world();
    const { captureUi, countUiClicks } = await uiAuditHelper();
    const capture = async (name) => {
      await captureUi(
        page,
        { project: { metadata: { uiAudit: true } }, outputPath: (file) => path.join(q.out, file) },
        name + '.png'
      );
      await q.checkpoint(name + '-state');
    };
    const picker = page.getByTestId('build-grid-mode');
    const choose = async (value) => {
      const counter = await countUiClicks(page, true);
      await tap(picker);
      await tap(page.locator('[role=option][data-value="' + value + '"]'));
      await expect(picker).toHaveAttribute('data-value', value);
      q.check('grid-choice-' + value + '-two-taps', (await counter.count()) === 2, {
        taps: await counter.count(),
      });
      await counter.stop();
    };
    const stock = (state) =>
      state.inventory.filter((i) => i.id === 'regolith').reduce((n, i) => n + i.quantity, 0);
    const poses = (state) =>
      state.sites.map((s) => ({ id: s.id, position: s.position, rotation: s.rotation }));
    const framePoint = async (point) =>
      page.evaluate((p) => {
        const c = window.__colonyStores().get('colony').waterContext();
        if (c.engineOrigin.chart !== 'raster') throw Error('This fixture expects a raster chart');
        return {
          x: p.x + c.engineOrigin.x - c.resourceFrame.origin.x,
          z: p.z + c.engineOrigin.z - c.resourceFrame.origin.z,
        };
      }, point);
    const onGrid = async (point) => {
      const p = await framePoint(point);
      return (
        Math.abs(p.x / 3 - Math.round(p.x / 3)) < 0.0001 &&
        Math.abs(p.z / 3 - Math.round(p.z / 3)) < 0.0001
      );
    };
    const projectOffset = async (x, z) =>
      page.evaluate(
        ({ x, z }) => {
          const scene = window.scene,
            c = scene.activeCamera,
            V = c.position.constructor,
            M = scene.getTransformMatrix().constructor;
          const foot = scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
          const p = foot.position.add(new V(x, 0, z));
          const ground = window.terrainManager.sampleHeightAtEngine(p.x, p.z);
          if (!ground) throw Error('Ground not loaded');
          p.y = ground.y;
          const s = V.Project(
            p,
            M.Identity(),
            c.getTransformationMatrix(),
            c.viewport.toGlobal(innerWidth, innerHeight)
          );
          return {
            x: s.x,
            y: s.y,
            clear: !!document.elementFromPoint(s.x, s.y)?.closest('[data-testid="world-ground"]'),
          };
        },
        { x, z }
      );
    const groundTap = async (x, z) => {
      const p = await projectOffset(x, z);
      if (!p.clear) throw Error('Requested ground input is covered; no forced input');
      await page.touchscreen.tap(p.x, p.y);
      q.log('trusted-ground-tap', { x, z, screen: p });
    };
    await tap(world.getByRole('button', { name: 'Manage', exact: true }));
    for (const size of [
      { width: 320, height: 844 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
    ]) {
      await page.setViewportSize(size);
      await expect(picker).toHaveAttribute('data-value', 'guides');
      await capture('guides-' + size.width);
      await tap(picker);
      await capture('view-picker-' + size.width);
      await page.keyboard.press('Escape');
      await expect(picker).toHaveAttribute('aria-expanded', 'false');
    }
    const original = await q.state();
    await choose('guides');
    await choose('off');
    await choose('guides');
    await choose('off');
    q.check(
      'view-settings-do-not-spend-or-move',
      stock(await q.state()) === stock(original) &&
        JSON.stringify(poses(await q.state())) === JSON.stringify(poses(original)),
      true
    );
    await q.place('replicator_01', { name: 'paid', x: 8.4, z: 7.3, turns: 1 });
    const first = await q.state(),
      firstSite = first.sites.find((s) => s.id === q.aliases.paid);
    q.check('one-paid-placement-charges-once', stock(first) === stock(original) - 3, {
      before: stock(original),
      after: stock(first),
    });
    q.check(
      'initial-free-pose-is-off-grid',
      !(await onGrid(firstSite.position)),
      firstSite.position
    );
    await capture('paid-free-placement');
    await choose('snap');
    await tap(page.getByTestId('construction-undo'));
    await q.waitFor((s) => s.sites.length === original.sites.length);
    q.check('undo-refunds-once', stock(await q.state()) === stock(original), true);
    await tap(page.getByTestId('construction-redo'));
    await q.waitFor((s) => s.sites.length === first.sites.length);
    q.check(
      'redo-preserves-off-grid-pose-and-payment',
      JSON.stringify(poses(await q.state())) === JSON.stringify(poses(first)) &&
        stock(await q.state()) === stock(first),
      firstSite
    );
    await tap(page.getByTestId('move-structure'));
    await tap(world.getByRole('button', { name: 'Center on player', exact: true }));
    await groundTap(-9.2, 8.3);
    await expect(page.getByTestId('world-place')).toBeEnabled();
    await capture('snapped-move-preview');
    await tap(world.getByRole('button', { name: 'Cancel move', exact: true }));
    q.check(
      'move-cancel-preserves-original-and-stock',
      JSON.stringify(poses(await q.state())) === JSON.stringify(poses(first)) &&
        stock(await q.state()) === stock(first),
      true
    );
    await tap(page.getByTestId('move-structure'));
    await groundTap(-9.2, 8.3);
    await expect(page.getByTestId('world-place')).toBeEnabled();
    await tap(page.getByTestId('world-place'));
    await expect(page.getByTestId('site-receipt')).toBeVisible();
    const moved = await q.state(),
      movedSite = moved.sites.find((s) => s.id === q.aliases.paid);
    q.check(
      'move-snaps-and-charges-one-fee',
      (await onGrid(movedSite.position)) && stock(moved) === stock(first) - 1,
      movedSite
    );
    await tap(page.getByTestId('construction-undo'));
    await q.waitFor((s) => JSON.stringify(poses(s)) === JSON.stringify(poses(first)));
    q.check('move-undo-restores-exact-free-pose', stock(await q.state()) === stock(first), true);
    await tap(page.getByTestId('construction-redo'));
    await q.waitFor((s) => JSON.stringify(poses(s)) === JSON.stringify(poses(moved)));
    q.check('move-redo-restores-exact-snapped-pose', stock(await q.state()) === stock(moved), true);
    await tap(page.getByTestId('place-another'));
    await expect(page.getByRole('spinbutton', { name: 'Building angle in degrees' })).toHaveValue(
      '15'
    );
    await groundTap(0.3, 12.1);
    await expect(page.getByTestId('world-place')).toBeEnabled();
    await capture('repeat-snapped-preview');
    await tap(page.getByTestId('world-place'));
    const pair = await q.waitFor((s) => s.sites.length === moved.sites.length + 1);
    const second = pair.sites.find((s) => !moved.sites.some((p) => p.id === s.id));
    q.check(
      'repeat-keeps-design-turn-grid-and-single-price',
      second.blueprintId === 'replicator_01' &&
        (await onGrid(second.position)) &&
        stock(pair) === stock(moved) - 3,
      second
    );
    await q.tool('Roads');
    await tap(world.getByRole('button', { name: 'Center on player', exact: true }));
    await groundTap(-10.4, 19.3);
    await groundTap(11.2, 19.3);
    await expect(page.getByTestId('build-road')).toBeEnabled();
    await capture('snapped-road-preview');
    await tap(page.getByTestId('build-road'));
    const road = await q.waitFor((s) => (s.production.roads?.edges.length ?? 0) > 0);
    q.check(
      'road-nodes-snap-to-regional-grid',
      road.production.roads.nodes.every((n) => {
        const origin = road.colony.waterFrame.origin;
        return (
          Math.abs((n.x - origin.x) / 3 - Math.round((n.x - origin.x) / 3)) < 0.0001 &&
          Math.abs((n.z - origin.z) / 3 - Math.round((n.z - origin.z) / 3)) < 0.0001
        );
      }),
      road.production.roads.nodes
    );
    await q.place('replicator_01', { name: 'attached', x: -9.1, z: -8.2 });
    const attachment = (await q.state()).sites.find((s) => s.id === q.aliases.attached);
    q.check(
      'foundation-attachment-outranks-grid',
      attachment.foundationId === q.aliases.existing && !(await onGrid(attachment.position)),
      attachment
    );
    await tap(world.getByRole('button', { name: 'Structures', exact: true }));
    const market = page.getByTestId('structure-market');
    await market.getByRole('searchbox', { name: 'Search structures' }).fill('Landing Pad');
    await tap(market.getByTestId('blueprint-landing_pad_01'));
    await tap(market.getByTestId('build-blueprint-landing_pad_01'));
    await groundTap(10.2, -8.3);
    const landingAim = await page.evaluate(() => window.__colonyStores().get('building').worldAim);
    q.check('landing-preview-snaps', await onGrid(landingAim), landingAim);
    await capture('snapped-landing-preview');
    const beforeTerrain = await q.state();
    await q.tool('Terrain');
    await tap(world.getByRole('button', { name: 'Oval ⇄', exact: true }));
    const from = await projectOffset(-2.2, -12.2),
      to = await projectOffset(7.2, -6.2);
    if (!from.clear || !to.clear) throw Error('Rectangle drag is covered');
    await q.drag(from.x, from.y, to.x - from.x, to.y - from.y);
    await expect(page.getByTestId('pad-area')).toContainText('9 × 6 m');
    await capture('snapped-rectangle-pad');
    await tap(world.getByRole('button', { name: 'Polygon', exact: true }));
    await groundTap(0.2, -12.2);
    await groundTap(6.2, -12.2);
    await groundTap(6.2, -6.2);
    await capture('snapped-terrain-outline');
    await tap(world.getByRole('button', { name: 'Manage', exact: true }));
    q.check('terrain-draft-does-not-spend', stock(await q.state()) === stock(beforeTerrain), true);
    await capture('return-to-dashboard');
    q.note(
      'Prepared flat-terrain fixture, not a natural-site or earned-resource strategy claim. Root is sole QA owner. All post-setup changes use trusted touch/form/keyboard input; page evaluation observes coordinates, stores and rendered geometry only. Setting Escape: one tap plus one key, no selection. Cost checks are flat-fixture prices. Snap changes future ground picks, never saved/history poses.'
    );
  },
  async afterReload(q, before, after) {
    await q.world();
    await expect(q.page.getByTestId('build-grid-mode')).toHaveAttribute('data-value', 'snap');
    q.check(
      'reload-retains-sites-and-road',
      JSON.stringify(before.sites) === JSON.stringify(after.sites) &&
        JSON.stringify(before.production.roads) === JSON.stringify(after.production.roads),
      true
    );
    await q.checkpoint('snapped-grid-after-reload');
  },
};
