import { expect } from '@playwright/test';
import path from 'node:path';
import { uiAuditHelper } from '../ui-audit-helper.mjs';

export default function (options = {}) {
  return {
    mode: 'fixture',
    touch: true,
    timeout: 360000,
    hypothesis:
      'The live resource dashboard and extractor survey can be read and dismissed on phone and iPad without spending materials or changing the colony.',
    async run(q) {
      if (!q.resumed) throw Error('Audit requires the retained prepared colony, not new grants');
      const { page, activate: tap } = q;
      const { captureUi, countUiClicks } = await uiAuditHelper();
      const capture = async (name) => {
        await captureUi(
          page,
          {
            project: { metadata: { uiAudit: true } },
            outputPath: (file) => path.join(q.out, file),
          },
          name + '.png'
        );
        await q.checkpoint(name + '-state');
      };
      const original = await q.state();
      q.log(
        'visible-model-world-bounds',
        await page.evaluate(() => {
          const sites = window.__colonyStores().get('building').placedBuildings;
          return sites.map((site) => {
            const parts = window.scene.meshes.filter((mesh) => {
              if (
                !mesh.isVisible ||
                mesh.visibility <= 0 ||
                !mesh.isEnabled() ||
                !mesh.getTotalVertices()
              )
                return false;
              for (let node = mesh; node; node = node.parent)
                if (node.metadata?.buildingId === site.id) return true;
              return false;
            });
            if (!parts.length) return { id: site.id, blueprint: site.blueprintId, loaded: false };
            const boxes = parts.map((mesh) => mesh.getBoundingInfo().boundingBox);
            const span = (axis) =>
              Math.max(...boxes.map((b) => b.maximumWorld[axis])) -
              Math.min(...boxes.map((b) => b.minimumWorld[axis]));
            return {
              id: site.id,
              blueprint: site.blueprintId,
              loaded: true,
              parts: parts.length,
              width: span('x'),
              depth: span('z'),
              height: span('y'),
              rotation: site.rotation,
              basis:
                'Visible enabled rendered geometry world AABB at this saved rotation; not unrotated art dimensions or clearance.',
            };
          });
        })
      );
      const world = await q.world();
      await tap(world.getByRole('button', { name: 'Manage', exact: true }));
      await tap(world.getByRole('button', { name: 'Center on player', exact: true }));
      for (const size of options['water-only'] === 'true'
        ? []
        : [
            { width: 390, height: 844 },
            { width: 844, height: 390 },
            { width: 1024, height: 768 },
            { width: 768, height: 1024 },
          ]) {
        await page.setViewportSize(size);
        await expect(page.locator('[data-resource]')).toHaveCount(5);
        await capture('live-dashboard-' + size.width);
        for (const resource of ['power', 'oxygen']) {
          const button = page.locator('[data-resource=' + resource + '] button');
          const counter = await countUiClicks(page, true);
          await tap(button);
          await expect(page.getByRole('tooltip')).toBeVisible();
          await capture('live-' + resource + '-' + size.width);
          await tap(button);
          await expect(page.getByRole('tooltip')).toHaveCount(0);
          q.check(resource + '-' + size.width + '-two-taps', (await counter.count()) === 2, {
            inputs: await counter.count(),
          });
          await counter.stop();
        }
      }
      await page.setViewportSize({ width: 1024, height: 768 });
      await tap(world.getByRole('button', { name: 'Structures', exact: true }));
      const market = page.getByTestId('structure-market');
      await market.getByRole('searchbox', { name: 'Search structures' }).fill('Water Extractor');
      await tap(market.getByTestId('blueprint-water_extractor_01'));
      await expect(market.getByTestId('build-blueprint-water_extractor_01')).toBeVisible();
      await capture('live-extractor-catalog-details');
      await tap(market.getByTestId('build-blueprint-water_extractor_01'));
      const ice = page.getByTestId('ice-map');
      await expect(ice).toBeVisible();
      if (options['grid-mode-test'] === 'true') {
        const grid = page.getByTestId('build-grid-mode');
        for (const value of ['off', 'snap', 'guides']) {
          await tap(grid);
          await tap(page.locator('[role=option][data-value="' + value + '"]'));
          await expect(grid).toHaveAttribute('data-value', value);
          await expect(ice).toHaveAttribute('aria-pressed', 'true');
          const layers = await page.evaluate(() => ({ grid: !!window.scene.getMeshByName('build-grid'), water: !!window.scene.getMeshByName('construction-ice') }));
          q.check('water-independent-of-grid-' + value, layers.water && layers.grid === (value === 'snap'), layers);
          await capture('water-grid-mode-' + value);
        }
      }

      await tap(world.getByRole('button', { name: 'Center on player', exact: true }));
      await tap(world.getByRole('button', { name: 'Zoom in', exact: true }));
      for (const size of [
        { width: 1024, height: 768 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(size);
        if (size.width === 390) await q.drag(190, 220, -175, -65, true);
        await expect(ice).toHaveAttribute('aria-pressed', 'true');
        await capture('live-water-on-' + size.width);
        if (options['open-view'] === 'true') {
          const view = page.getByTestId('build-grid-mode');
          await tap(view);
          await capture('water-view-picker-' + size.width);
          await tap(view);
          await expect(view).toHaveAttribute('aria-expanded', 'false');
        }
        await tap(ice);
        await expect(ice).toHaveAttribute('aria-pressed', 'false');
        await capture('live-water-off-' + size.width);
        await tap(ice);
        await expect(ice).toHaveAttribute('aria-pressed', 'true');
      }
      await tap(world.getByRole('button', { name: 'Manage', exact: true }));
      await expect(page.locator('[data-resource]')).toHaveCount(5);
      const after = await q.state();
      q.check(
        'audit-does-not-build-or-pause',
        original.sites.length === after.sites.length &&
          JSON.stringify(original.colony.disabled) === JSON.stringify(after.colony.disabled),
        {
          before: original.sites.length,
          after: after.sites.length,
          disabled: after.colony.disabled,
        }
      );
      q.note(
        'Compiled live or local candidate game (see target URL and served revision) in a disposable touch context; retained prepared colony, zero new grants. Viewport emulation, not physical iPad/Safari. Catalog preview and water toggle only: no construction, terrain edits or hidden mutations. Search typing, camera and viewport changes are separate from measured disclosure taps.'
      );
      await capture('live-return-to-dashboard');
    },
    async afterReload(q, before, after) {
      q.check(
        'audit-enable-state-persists',
        JSON.stringify(before.colony.disabled) === JSON.stringify(after.colony.disabled),
        after.colony.disabled
      );
      const world = await q.world();
      await q.activate(world.getByRole('button', { name: 'Manage', exact: true }));
      await expect(q.page.locator('[data-resource]')).toHaveCount(5);
      await q.checkpoint('live-dashboard-after-reload');
    },
  };
}
