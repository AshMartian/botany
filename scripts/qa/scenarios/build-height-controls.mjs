import fs from 'node:fs/promises';
import path from 'node:path';
import { chooseOption } from '../ui-select.mjs';
import { uiAuditHelper } from '../ui-audit-helper.mjs';
import { observedRegolith } from './factory-move.mjs';
import { verifyGrade } from './structure-terrain-buffer.mjs';

async function modelAudit(qa) {
  const rows = await qa.page.evaluate(async () => {
    const { BuildRegistry } = await import('/src/models/building/BuildRegistry.ts');
    const { createBuildingModel } = await import('/src/models/building/BuildingModel.ts');
    const { structureSupport } = await import('/src/models/building/StructureSupport.ts');
    const { arrangeFactory } = await import('/src/models/building/Arcology.ts');
    const { presetPlan } = await import('/src/models/building/FloorPlan.ts');
    const Vector3 = window.scene.activeCamera.position.constructor;
    const rows = [];
    const catalog = BuildRegistry.getAllBlueprints();
    for (const bp of catalog) {
      const variants = [bp];
      if (bp.id === 'industrial_factory_01')
        for (const expansion of [1, 2, 8])
          variants.push({ ...bp, previewFactoryExpansion: expansion });
      if (bp.proceduralPreset === 'residential_tower')
        variants.push({ ...bp, floorPlan: presetPlan() });
      if (bp.id === 'terrain_pad_01')
        for (const footprint of [
          { shape: 'rectangle', width: 8, depth: 6 },
          { shape: 'round', width: 8, depth: 6 },
          {
            shape: 'polygon',
            points: [
              { x: -4, z: -3 },
              { x: 4, z: -3 },
              { x: 1, z: 3 },
              { x: -4, z: 1 },
            ],
          },
        ])
          variants.push({ ...bp, foundationFootprint: footprint });
      for (const [index, variant] of variants.entries())
        for (const prefix of ['ghost_', 'placed_']) {
          const root = await createBuildingModel(
            variant,
            prefix + bp.id + '_support_audit_' + index,
            window.scene
          );
          if (prefix === 'placed_' && variant.previewFactoryExpansion)
            arrangeFactory(root, [], variant.previewFactoryExpansion);
          const bounds = {
            min: { x: Infinity, y: Infinity, z: Infinity },
            max: { x: -Infinity, y: -Infinity, z: -Infinity },
          };
          const planes = new Map();
          let contact = 0;
          for (const mesh of root
            .getChildMeshes()
            .filter((m) => !m.name.endsWith('_pool') && !m.name.endsWith('_aim'))) {
            const v = mesh.getVerticesData('position') ?? [],
              indices = mesh.getIndices() ?? [];
            mesh.computeWorldMatrix(true);
            const positions = [];
            for (let i = 0; i < v.length; i += 3) {
              const p = Vector3.TransformCoordinates(
                Vector3.FromArray(v, i),
                mesh.getWorldMatrix()
              );
              positions.push(p);
              for (const axis of ['x', 'y', 'z']) {
                bounds.min[axis] = Math.min(bounds.min[axis], p[axis]);
                bounds.max[axis] = Math.max(bounds.max[axis], p[axis]);
              }
              if (p.y < 0.1) contact = Math.max(contact, Math.hypot(p.x, p.z));
            }
            for (let i = 0; i < indices.length; i += 3) {
              const [a, b, c] = indices.slice(i, i + 3).map((i) => positions[i]);
              if (
                !a ||
                !b ||
                !c ||
                a.y > 1 ||
                a.y < -0.01 ||
                Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y) > 0.0001
              )
                continue;
              const area = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2;
              const key = a.y.toFixed(3);
              planes.set(key, (planes.get(key) ?? 0) + area);
            }
          }
          rows.push({
            id: bp.id,
            variant: index,
            prefix,
            source: root.metadata?.modelSource ?? 'shared procedural',
            prefabRequested: bp.prefabPath ?? '',
            support: structureSupport(variant),
            bounds,
            contact,
            planes: [...planes].sort((a, b) => b[1] - a[1]).slice(0, 12),
          });
          root.dispose(false, false);
        }
    }
    return rows;
  });
  await fs.writeFile(
    path.join(qa.out, 'actual-model-support-audit.json'),
    JSON.stringify(rows, null, 2)
  );
  qa.check(
    'all-catalog-models-measured',
    rows.length >= 60 && rows.every((r) => Number.isFinite(r.bounds.min.y)),
    { variants: rows.length, prefabs: rows.filter((r) => r.source === 'prefab').map((r) => r.id) }
  );
  qa.check(
    'all-actual-model-contacts-fit-declared-support',
    rows.every((r) => r.contact <= r.support.radius + 0.01),
    rows.map((r) => ({
      id: r.id,
      variant: r.variant,
      prefix: r.prefix,
      contact: r.contact,
      radius: r.support.radius,
    }))
  );
  qa.check(
    'finished-floor-datums-match-horizontal-geometry',
    rows
      .filter((r) => r.support.kind !== 'ground')
      .every((r) =>
        r.planes.some(([y, area]) => Math.abs(Number(y) - r.support.floor) < 0.002 && area > 0.1)
      ),
    rows
      .filter((r) => r.support.kind !== 'ground')
      .map((r) => ({
        id: r.id,
        variant: r.variant,
        prefix: r.prefix,
        floor: r.support.floor,
        planes: r.planes,
      }))
  );
}

async function prepare(qa, blueprint, x, z) {
  const { page, activate } = qa,
    ui = await qa.world(),
    market = ui.getByTestId('structure-market');
  if (!(await market.isVisible())) {
    const back = ui.getByTestId('back-to-market');
    if (await back.isVisible()) await activate(back);
    else await activate(ui.getByRole('button', { name: 'Structures', exact: true }));
  }
  const card = market.getByTestId('blueprint-' + blueprint);
  if (qa.touch) await activate(card);
  else await card.hover();
  await activate(market.getByTestId('build-blueprint-' + blueprint));
  await market.waitFor({ state: 'hidden' });
  await tapOffset(qa, x, z, 'height-placement');
  await page.waitForFunction(async (id) => {
    const { activePlacement } = await import('/src/services/BuildingPlacementService.ts');
    const root = activePlacement()?.getGhostMesh();
    return (
      root?.name.startsWith('ghost_' + id + '_') &&
      root.getChildMeshes().some((m) => m.isEnabled() && m.isVisible)
    );
  }, blueprint);
  await page.getByTestId('build-height-control').waitFor();
  await page.waitForFunction(() => !window.__colonyStores().get('build-height').quoting);
  return ui;
}
async function tapOffset(qa, x, z, label = 'utility-ground') {
  const project = () =>
    qa.page.evaluate(
      ({ x, z }) => {
        const s = window.scene,
          c = s.activeCamera,
          V = c.position.constructor,
          M = s.getTransformMatrix().constructor,
          player = window.__GAME_DEBUG__.getState().playerPosition;
        const p = new V(player.x + x, 0, player.z + z);
        p.y = window.terrainManager.sampleHeightAtEngine(p.x, p.z).y;
        const q = V.Project(
          p,
          M.Identity(),
          c.getTransformationMatrix(),
          c.viewport.toGlobal(innerWidth, innerHeight)
        );
        return {
          x: q.x,
          y: q.y,
          clear: !!document.elementFromPoint(q.x, q.y)?.closest('[data-testid=world-ground]'),
        };
      },
      { x, z }
    );
  let point = await project();
  for (let step = 0; step < 8 && !point.clear; step++) {
    await qa.activate(
      qa.page.getByTestId('world-build-view').getByRole('button', { name: 'Zoom out', exact: true })
    );
    await qa.page.waitForTimeout(100);
    point = await project();
    qa.log(label + '-reframe', { step: step + 1, input: 'normal camera Zoom out' });
  }
  if (!point.clear) {
    // At the zoom limit a bottom panel still covers some ground. Use the same
    // real right-drag/two-finger pan as inspection to expose the prescribed site.
    for (let step = 0; step < 4; step++) {
      const pan = await qa.page.evaluate(
        ({ point, touch }) => {
          const panel = document.querySelector('.command-panel')?.getBoundingClientRect();
          const bottomPanel = panel && panel.width > innerWidth * 0.6;
          const left = 8,
            top = 76,
            right = bottomPanel
              ? innerWidth - 8
              : Math.min(innerWidth - 8, panel?.left ?? innerWidth),
            bottom = bottomPanel ? panel.top - 70 : innerHeight - 80;
          const targetX = (left + right) / 2,
            targetY = top + (bottom - top) * 0.55;
          const dx = Math.max(-150, Math.min(150, targetX - point.x)),
            dy = Math.max(-150, Math.min(150, targetY - point.y));
          const clear = (x, y) =>
            (touch
              ? [
                  [0, 0],
                  [-16, -16],
                  [16, 16],
                ]
              : [[0, 0]]
            ).every(
              ([ox, oy]) =>
                !!document.elementFromPoint(x + ox, y + oy)?.closest('[data-testid=world-ground]')
            );
          for (const fx of [0.2, 0.35, 0.5, 0.65, 0.8])
            for (const fy of [0.7, 0.55, 0.4]) {
              const x = left + (right - left) * fx,
                y = top + (bottom - top) * fy;
              for (const scale of [1, 0.5, 0.25])
                if (clear(x, y) && clear(x + dx * scale, y + dy * scale))
                  return {
                    x,
                    y,
                    dx: dx * scale,
                    dy: dy * scale,
                    error: Math.hypot(targetX - point.x, targetY - point.y),
                  };
            }
          return null;
        },
        { point, touch: qa.touch }
      );
      if (!pan) break;
      if (point.clear && pan.error < 25) break;
      await qa.drag(pan.x, pan.y, pan.dx, pan.dy, true);
      await qa.page.waitForTimeout(120);
      point = await project();
      qa.log(label + '-pan', {
        step: step + 1,
        gesture: pan,
        point,
        input: qa.touch ? 'two-finger pan' : 'right-mouse pan',
      });
    }
  }
  if (!point.clear)
    throw Error('Ground tap covered after bounded camera reframing: ' + JSON.stringify(point));
  if (qa.touch) await qa.page.touchscreen.tap(point.x, point.y);
  else await qa.page.mouse.click(point.x, point.y);
}
async function pipeTrial(qa) {
  const { page, activate } = qa;
  await qa.tool('Pipe');
  await chooseOption(
    page.getByRole('combobox', { name: 'Line source', exact: true }),
    qa.aliases.pump
  );
  await chooseOption(
    page.getByRole('combobox', { name: 'Line destination', exact: true }),
    qa.aliases.tank
  );
  await tapOffset(qa, 17, 12);
  await tapOffset(qa, 17, 16);
  for (let n = 0; n < 2; n++)
    await activate(
      page.getByTestId('world-build-view').getByRole('button', { name: 'Zoom out', exact: true })
    );
  await activate(page.getByRole('button', { name: 'Select bend 2', exact: true }));
  const otherHeight = page.getByRole('spinbutton', {
    name: 'Pipe bend height relative to A (m)',
    exact: true,
  });
  await otherHeight.fill('2');
  await otherHeight.blur();
  qa.log('multi-bend-pipe-setup', {
    additionalGroundPoints: 1,
    cameraZoomOut: 2,
    otherBendHeight: 2,
  });
  await activate(page.getByRole('button', { name: 'Select bend 1', exact: true }));
  const field = page.getByRole('spinbutton', {
    name: 'Pipe bend height relative to A (m)',
    exact: true,
  });
  await field.fill('2');
  await page.keyboard.press('Escape');
  qa.check(
    'pipe-field-escape-restores-ground-and-route',
    (await page.getByRole('button', { name: 'Ground', exact: true }).isDisabled()) &&
      (await page.getByRole('button', { name: 'Select bend 1', exact: true }).isVisible()),
    await field.inputValue()
  );
  await field.fill('3');
  await field.blur();
  await field.fill('4');
  await page.keyboard.press('Escape');
  qa.check(
    'pipe-field-escape-restores-raised-height',
    Math.abs(Number(await field.inputValue()) - 3) < 0.002,
    await field.inputValue()
  );
  await activate(page.getByRole('button', { name: 'Select bend 2', exact: true }));
  qa.check(
    'pipe-local-escape-preserves-other-bend',
    Math.abs(Number(await field.inputValue()) - 2) < 0.002,
    await field.inputValue()
  );
  await activate(page.getByRole('button', { name: 'Select bend 1', exact: true }));
  await capture(qa, 'raised-pipe-draft');
  await activate(page.getByTestId('height-handle-up'));
  qa.check(
    'common-pipe-handle-increments-tenth',
    Math.abs(Number(await field.inputValue()) - 3.1) < 0.002,
    await field.inputValue()
  );
  const prior = await qa.state();
  const ironBefore = prior.inventory
    .filter((i) => i.id === 'iron')
    .reduce((n, i) => n + i.quantity, 0);
  await activate(page.getByTestId('world-connect'));
  const after = await qa.waitFor((s) =>
    (s.production.lines ?? []).some(
      (l) => l.kind === 'pipe' && l.from === qa.aliases.pump && l.to === qa.aliases.tank
    )
  );
  const line = after.production.lines.find(
    (l) => l.kind === 'pipe' && l.from === qa.aliases.pump && l.to === qa.aliases.tank
  );
  const ironAfter = after.inventory
    .filter((i) => i.id === 'iron')
    .reduce((n, i) => n + i.quantity, 0);
  qa.check(
    'paid-pipe-retains-bend-height',
    line.bends.length === 2 &&
      Math.abs(line.bends[0].y - 3.1) < 0.002 &&
      Math.abs(line.bends[1].y - 2) < 0.002,
    line
  );
  qa.check('paid-pipe-sections-charge-once', ironBefore - ironAfter === line.sections, {
    ironBefore,
    ironAfter,
    line,
  });
  qa.log('pipe-command-count', {
    setup: 'tool picker, two endpoint pickers, ground tap, bend selection',
    correction: 'numeric field and one arrow tap',
    commit: 'one Connect',
  });
  await capture(qa, 'paid-raised-pipe');
}
async function beltTrial(qa) {
  const { page, activate } = qa;
  await qa.tool('Conveyor');
  await chooseOption(
    page.getByRole('combobox', { name: 'Line source', exact: true }),
    qa.aliases.refinery
  );
  await chooseOption(
    page.getByRole('combobox', { name: 'Line destination', exact: true }),
    qa.aliases.factory
  );
  await activate(page.getByTestId('edit-route'));
  await tapOffset(qa, -6, 22);
  // Adding a conveyor bend selects it already; the precision field is ready.
  await page
    .getByRole('spinbutton', { name: 'Conveyor bend height relative to A (m)', exact: true })
    .waitFor();
  const field = page.getByRole('spinbutton', {
    name: 'Conveyor bend height relative to A (m)',
    exact: true,
  });
  await field.fill('1');
  await page.keyboard.press('Escape');
  qa.check(
    'conveyor-field-escape-restores-ground-and-route',
    (await page.getByRole('button', { name: 'Ground', exact: true }).isDisabled()) &&
      (await page.getByRole('button', { name: 'Select bend 1', exact: true }).isVisible()),
    await field.inputValue()
  );
  await field.fill('2');
  await field.blur();
  await field.fill('3');
  await page.keyboard.press('Escape');
  qa.check(
    'conveyor-field-escape-restores-raised-height',
    Math.abs(Number(await field.inputValue()) - 2) < 0.002,
    await field.inputValue()
  );
  await activate(page.getByTestId('height-handle-up'));
  qa.check(
    'common-conveyor-handle-increments-tenth',
    Math.abs(Number(await field.inputValue()) - 2.1) < 0.002,
    await field.inputValue()
  );
  await capture(qa, 'raised-conveyor-draft');
  await activate(page.getByTestId('world-connect'));
  const after = await qa.waitFor((s) =>
    (s.production.lines ?? []).some(
      (l) => l.kind === 'belt' && l.from === qa.aliases.refinery && l.to === qa.aliases.factory
    )
  );
  const line = after.production.lines.find(
    (l) => l.kind === 'belt' && l.from === qa.aliases.refinery && l.to === qa.aliases.factory
  );
  qa.check('paid-conveyor-retains-bend-height', Math.abs(line.bends[0].y - 2.1) < 0.002, line);
  await capture(qa, 'paid-raised-conveyor');
}
async function tallAndSuitTrial(qa) {
  const { page, activate } = qa;
  await prepare(qa, 'residential_tower_01', 0, 8);
  const controls = await page.locator('.height-hit').evaluateAll((nodes) =>
    nodes.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.getAttribute('aria-label'),
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        hit: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el,
        visible: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      };
    })
  );
  qa.check(
    'tall-building-height-handles-remain-visible',
    controls.length === 2 && controls.every((c) => c.visible && c.hit),
    controls
  );
  await capture(qa, 'tall-preview-height-handles');
}
async function suitTrial(qa) {
  const { page, activate } = qa;
  await prepare(qa, 'replicator_01', 0, 8);
  const number = page.getByRole('spinbutton', { name: 'Build height offset in metres' });
  await number.fill('0.2');
  await number.blur();
  await settle(qa);
  const plane = await heights(qa),
    funds = await observedRegolith(qa);
  await activate(page.getByTestId('place-on-foot'));
  await page
    .getByTestId('world-build-view')
    .waitFor({ state: 'hidden' })
    .catch(() => {});
  // The drone may leave a stale pose for one frame while the suit camera takes over.
  await page.waitForFunction(() => window.scene.activeCamera.name !== 'construction-view');
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  );
  if (await page.evaluate(() => !!document.pointerLockElement)) await page.keyboard.press('Escape');
  if (qa.touch) {
    const look = await page.locator('#controller_look').boundingBox();
    await qa.drag(look.x + look.width * 0.6, look.y + look.height * 0.3, 0, 80);
  } else {
    const size = page.viewportSize();
    await qa.drag(size.width * 0.45, size.height * 0.4, 0, 80, true);
  }
  qa.log('suit-ground-aim', {
    input: qa.touch ? 'one-finger look drag' : 'right-mouse look drag',
    dy: 80,
  });
  await page.waitForFunction(
    async () => {
      const { activePlacement } = await import('/src/services/BuildingPlacementService.ts');
      return !!activePlacement()?.heightControl();
    },
    null,
    { timeout: 10000 }
  );
  await page.locator('.on-foot-height summary').waitFor();
  qa.check('suit-height-has-live-spatial-preview', true, await heights(qa));
  await activate(page.locator('.on-foot-height summary'));
  await page.getByTestId('build-height-control').waitFor();
  await settle(qa);
  qa.check(
    'suit-transfer-retains-chosen-level',
    Math.abs((await heights(qa)).level - plane.level) < 0.002,
    { plane, after: await heights(qa) }
  );
  const precision = page.getByRole('spinbutton', { name: 'Build height offset in metres' });
  const offset = Number(await precision.inputValue());
  await precision.fill(String(offset + 0.1));
  await precision.blur();
  await settle(qa);
  qa.check(
    'suit-precision-edit-is-unpaid',
    Math.abs(Number(await precision.inputValue()) - offset - 0.1) < 0.002 &&
      (await observedRegolith(qa)).total === funds.total,
    await heights(qa)
  );
  await capture(qa, 'suit-height-controls');
  const suitViewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 844 });
  await page.waitForFunction(() => {
    const hits = [...document.querySelectorAll('.height-hit')].filter(
      (el) => el.getClientRects().length > 0
    );
    return (
      hits.length === 2 &&
      hits.every((el) => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
      })
    );
  });
  const arrowPositions = await page.locator('.height-hit').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.getAttribute('aria-label'),
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      };
    })
  );
  qa.check(
    'suit-320-raise-stays-above-lower',
    arrowPositions.find((p) => p.name === 'Raise building').y <
      arrowPositions.find((p) => p.name === 'Lower building').y &&
      arrowPositions.every((p) => p.width >= 44 && p.height >= 44),
    arrowPositions
  );
  const arrowBefore = await heights(qa);
  await activate(page.getByTestId('height-handle-up'));
  await settle(qa);
  qa.check(
    'suit-320-real-raise-tap',
    Math.abs((await heights(qa)).target - arrowBefore.target - 0.1) < 0.002,
    await heights(qa)
  );
  await activate(page.getByTestId('height-handle-down'));
  await settle(qa);
  qa.check(
    'suit-320-real-lower-tap-restores-unpaid-height',
    Math.abs((await heights(qa)).target - arrowBefore.target) < 0.002 &&
      (await observedRegolith(qa)).total === funds.total,
    await heights(qa)
  );
  await capture(qa, 'suit-height-320x844');
  const fit = await page.locator('.on-foot-height').evaluate((el) => {
    const summary = el.querySelector('summary').getBoundingClientRect(),
      unit = el.querySelector('.height-number span:last-child').getBoundingClientRect(),
      r = el.getBoundingClientRect();
    return {
      summaryHeight: summary.height,
      unitRight: unit.right,
      right: r.right,
      scrollWidth: el.scrollWidth,
      width: el.clientWidth,
    };
  });
  qa.check(
    'suit-precision-fits-320px',
    fit.summaryHeight >= 44 &&
      fit.summaryHeight <= 48 &&
      fit.unitRight <= fit.right + 1 &&
      fit.scrollWidth <= fit.width + 1,
    fit
  );
  await activate(page.locator('.on-foot-height summary'));
  const compact = await page.locator('.gameplay-action-dock').boundingBox();
  qa.check('collapsed-suit-height-stays-compact', compact.width <= 160, compact);
  await capture(qa, 'suit-height-collapsed-320x844');
  await page.setViewportSize(suitViewport);
  await activate(page.getByRole('button', { name: 'Cancel', exact: true }));
  await page.waitForFunction(() => !window.__colonyStores().get('building').isPlacing);
  qa.check('suit-cancel-spends-nothing', (await observedRegolith(qa)).total === funds.total, {
    funds,
    after: await observedRegolith(qa),
  });
}
async function moveHeightTrial(qa) {
  const { page, activate } = qa,
    ui = await qa.inspect('refinery');
  await activate(
    page.getByTestId('building-inspector').getByRole('tab', { name: 'Manage', exact: true })
  );
  const before = await qa.state(),
    funds = await observedRegolith(qa);
  await activate(ui.getByTestId('move-structure'));
  await page.getByTestId('build-height-control').waitFor();
  await settle(qa);
  qa.check(
    'move-starts-at-original-height-with-payment-disabled',
    Math.abs(
      (await heights(qa)).target - before.sites.find((s) => s.id === qa.aliases.refinery).position.y
    ) < 0.001 &&
      (await ui.getByTestId('world-place').isDisabled()) &&
      (await observedRegolith(qa)).total === funds.total,
    await heights(qa)
  );
  let field = page.getByRole('spinbutton', { name: 'Build height offset in metres' });
  await field.fill('0.2');
  await field.blur();
  await settle(qa);
  await capture(qa, 'move-height-draft');
  await activate(ui.getByRole('button', { name: 'Cancel move', exact: true }));
  qa.check(
    'move-height-cancel-retains-site-and-funds',
    JSON.stringify((await qa.state()).sites.find((s) => s.id === qa.aliases.refinery)) ===
      JSON.stringify(before.sites.find((s) => s.id === qa.aliases.refinery)) &&
      (await observedRegolith(qa)).total === funds.total,
    {
      before: before.sites.find((s) => s.id === qa.aliases.refinery),
      after: (await qa.state()).sites.find((s) => s.id === qa.aliases.refinery),
      funds,
      afterFunds: await observedRegolith(qa),
    }
  );
  await qa.inspect('refinery');
  await activate(
    page.getByTestId('building-inspector').getByRole('tab', { name: 'Manage', exact: true })
  );
  await activate(ui.getByTestId('move-structure'));
  await page.getByTestId('build-height-control').waitFor();
  await settle(qa);
  field = page.getByRole('spinbutton', { name: 'Build height offset in metres' });
  await field.fill('0.3');
  await field.blur();
  await settle(qa);
  const quote = await heights(qa);
  qa.log('vertical-move-inputs', {
    path: 'Manage → Move → offset → Place here',
    groundRepositionTaps: 0,
  });
  await activate(ui.getByTestId('world-place'));
  const after = await qa.waitFor(
    (s) =>
      Math.abs(
        s.sites.find((b) => b.id === qa.aliases.refinery).position.y -
          before.sites.find((b) => b.id === qa.aliases.refinery).position.y
      ) > 0.1
  );
  const prior = before.sites.find((s) => s.id === qa.aliases.refinery),
    moved = after.sites.find((s) => s.id === qa.aliases.refinery);
  qa.check(
    'vertical-only-move-retains-horizontal-position',
    Math.hypot(moved.position.x - prior.position.x, moved.position.z - prior.position.z) < 0.01,
    { prior, moved }
  );
  qa.check(
    'move-height-charges-exact-quote-once',
    funds.total - (await observedRegolith(qa)).total === 1 + quote.needed - quote.yield,
    {
      quote,
      funds,
      afterFunds: await observedRegolith(qa),
      site: after.sites.find((s) => s.id === qa.aliases.refinery),
    }
  );
  await verifyGrade(qa, 'refinery', 'moved-height-grade');
  const undo = ui.getByTestId('construction-undo');
  const targetsMove = await page.evaluate((id) => {
    const entry = window.__colonyStores().get('building').undoStack.at(-1);
    return !!entry?.before && entry.after.id === id;
  }, qa.aliases.refinery);
  const undoAvailable = (await undo.count()) > 0 && (await undo.isEnabled());
  qa.log('height-move-world-history', { undoAvailable, targetsMove });
  if (undoAvailable && targetsMove) {
    const paid = await observedRegolith(qa);
    await activate(undo);
    await page.waitForFunction(
      ({ id, original }) => {
        const site = window
          .__colonyStores()
          .get('building')
          .placedBuildings.find((s) => s.id === id);
        return (
          Math.abs(site.position.y - original) < 0.001 ||
          document.body.innerText.includes('Choose Move')
        );
      },
      { id: qa.aliases.refinery, original: prior.position.y }
    );
    const reversed = (await qa.state()).sites.find((s) => s.id === qa.aliases.refinery);
    if (Math.abs(reversed.position.y - prior.position.y) < 0.001) {
      await activate(ui.getByTestId('construction-redo'));
      await qa.waitFor(
        (state) =>
          Math.abs(
            state.sites.find((s) => s.id === qa.aliases.refinery).position.y - moved.position.y
          ) < 0.001
      );
      qa.check(
        'height-move-world-redo-restores-paid-pose-and-funds',
        (await observedRegolith(qa)).total === paid.total,
        { paid, after: await observedRegolith(qa) }
      );
      await verifyGrade(qa, 'refinery', 'redone-height-grade');
    } else {
      qa.check(
        'height-move-world-undo-refuses-without-spending',
        Math.abs(reversed.position.y - moved.position.y) < 0.001 &&
          (await observedRegolith(qa)).total === paid.total,
        { message: 'Choose Move', paid, after: await observedRegolith(qa), reversed }
      );
      qa.note(
        'Paid grading Move retained its existing world-undo restriction and Choose Move recovery; draft height Undo/Redo is verified separately.'
      );
      await capture(qa, 'paid-height-undo-recovery');
    }
  } else
    qa.note(
      'World Move undo is unavailable for this target; no paid terrain undo capability is claimed.'
    );
}
async function heights(qa) {
  return qa.page.evaluate(() => {
    const h = window.__colonyStores().get('build-height'),
      b = window.__colonyStores().get('building');
    return {
      mode: h.mode,
      level: h.level,
      target: h.target,
      ground: h.ground,
      floor: h.floor,
      reference: h.reference,
      quoting: h.quoting,
      needed: b.earthworksPreview.regolithNeeded,
      yield: b.earthworksPreview.regolithYield,
      canPlace: b.canPlace,
      canPlan: b.canPlan,
    };
  });
}
async function settle(qa) {
  await qa.page.waitForFunction(() => !window.__colonyStores().get('build-height').quoting);
}
async function capture(qa, label) {
  const { captureUi } = await uiAuditHelper();
  await captureUi(
    qa.page,
    { project: { metadata: { uiAudit: true } }, outputPath: (n) => path.join(qa.out, n) },
    label + '.png'
  );
  await qa.checkpoint(label);
}
export default function scenario(options = {}) {
  const runtimeErrors = [];
  const featureFailures = [];
  return {
    mode: 'fixture',
    timeout: 420000,
    location: { latitude: 16.875, longitude: -106.875 },
    hypothesis:
      'Build height changes remain unpaid drafts, snap finished floors, quote live earthworks exactly and persist the one paid placement; the same visible elevation grip adjusts utility bends.',
    inventory: { iron: 48, wire: 20, power_core: 4, regolith: 40 },
    layout: [
      { name: 'factory', blueprint: 'industrial_factory_01', x: -15, z: 16 },
      { name: 'pump', blueprint: 'water_extractor_01', x: 14, z: 4 },
      { name: 'tank', blueprint: 'water_tank_01', x: 14, z: 20 },
    ],
    async run(qa) {
      qa.page.on('pageerror', (error) => runtimeErrors.push(error.message));
      qa.note(
        'Prepared catalog/model audit and funded feature trial. Fixture structures and pack grants are setup assistance, not a fresh-save strategy result.'
      );
      await modelAudit(qa);
      const { page, activate } = qa;
      const ui = await qa.world();
      if (await ui.getByTestId('structure-market').isVisible())
        await activate(ui.getByRole('button', { name: 'Manage', exact: true }));
      await activate(ui.getByRole('button', { name: 'Zoom out', exact: true }));
      await activate(ui.getByRole('button', { name: 'Zoom out', exact: true }));
      const { countUiClicks } = await uiAuditHelper();
      const inputs = await countUiClicks(page, 'pointerup');
      const clicks = await countUiClicks(page);
      await prepare(qa, 'refinery_01', 0, 12);
      const start = await heights(qa),
        funds = await observedRegolith(qa);
      const offsetField = page.getByRole('spinbutton', { name: 'Build height offset in metres' });
      await offsetField.fill('4');
      await offsetField.blur();
      await settle(qa);
      const shortage = await heights(qa);
      qa.check(
        'live-regolith-shortage-blocks-build',
        shortage.canPlan &&
          shortage.needed + 5 > funds.total &&
          (await ui.getByTestId('world-place').isDisabled()),
        { shortage, funds }
      );
      await capture(qa, 'regolith-shortage');
      await page.getByRole('spinbutton', { name: 'Build height offset in metres' }).fill('0.6');
      await page.getByRole('spinbutton', { name: 'Build height offset in metres' }).blur();
      await settle(qa);
      const raised = await heights(qa);
      qa.check(
        'lowering-height-recovers-funded-build',
        await ui.getByTestId('world-place').isEnabled(),
        raised
      );
      qa.check(
        'explicit-offset-updates-preview',
        Math.abs(raised.target - raised.ground - 0.6) < 0.002,
        { start, raised }
      );
      qa.check('unpaid-height-draft', (await observedRegolith(qa)).total === funds.total, {
        funds,
        after: await observedRegolith(qa),
      });
      await capture(qa, 'raised-building-preview');
      const up = page.getByTestId('height-handle-up');
      await up.waitFor();
      const box = await up.boundingBox();
      qa.check('world-handle-touch-target', box.width >= 44 && box.height >= 44, box);
      await activate(up);
      await settle(qa);
      qa.check(
        'handle-tap-raises-tenth',
        Math.abs((await heights(qa)).target - raised.target - 0.1) < 0.002,
        await heights(qa)
      );
      const beforeDrag = await heights(qa),
        target = await up.boundingBox();
      if (qa.touch) {
        const session = await page.context().newCDPSession(page);
        try {
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [
              { id: 1, x: target.x + 22, y: target.y + 22, radiusX: 10, radiusY: 10, force: 1 },
            ],
          });
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [
              { id: 1, x: target.x + 22, y: target.y - 26, radiusX: 10, radiusY: 10, force: 1 },
            ],
          });
          await settle(qa);
          await capture(qa, 'height-grabbed');
          await page.keyboard.press('Escape');
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } finally {
          await session.detach();
        }
      } else {
        await page.mouse.move(target.x + 22, target.y + 22);
        await page.mouse.down();
        await page.mouse.move(target.x + 22, target.y - 26, { steps: 8 });
        await settle(qa);
        await capture(qa, 'height-grabbed');
        await page.keyboard.press('KeyF');
        await page.keyboard.press('KeyN');
        qa.check(
          'held-height-gesture-keeps-command-ownership',
          (await page.getByTestId('world-build-view').isVisible()) &&
            (await qa.state()).sites.length === 3,
          await heights(qa)
        );
        await page.keyboard.press('Escape');
        await page.mouse.up();
      }
      await settle(qa);
      qa.check(
        'escape-restores-height-draft',
        (await page.getByTestId('build-height-control').isVisible()) &&
          Math.abs((await heights(qa)).target - beforeDrag.target) < 0.002,
        { beforeDrag, after: await heights(qa) }
      );
      const dragTarget = await up.boundingBox();
      await qa.drag(dragTarget.x + 22, dragTarget.y + 22, 0, -24);
      await settle(qa);
      qa.check(
        'completed-height-drag-retains-preview',
        (await heights(qa)).mode === 'level' && (await qa.state()).sites.length === 3,
        await heights(qa)
      );
      const numeric = page.getByRole('spinbutton', { name: 'Build height offset in metres' });
      const correctionBefore = await heights(qa);
      await numeric.fill('1.2');
      await numeric.blur();
      await settle(qa);
      const correctionAfter = await heights(qa);
      await activate(ui.getByTestId('construction-undo'));
      await settle(qa);
      qa.check(
        'height-only-undo-restores-grade',
        Math.abs((await heights(qa)).target - correctionBefore.target) < 0.002,
        { before: correctionBefore, after: await heights(qa) }
      );
      await activate(ui.getByTestId('construction-redo'));
      await settle(qa);
      qa.check(
        'height-only-redo-restores-grade',
        Math.abs((await heights(qa)).target - correctionAfter.target) < 0.002,
        { before: correctionAfter, after: await heights(qa) }
      );
      await chooseOption(
        page.getByRole('combobox', { name: 'Match level', exact: true }),
        'site:' + qa.aliases.factory
      );
      await settle(qa);
      const matched = await heights(qa),
        factory = (await qa.state()).sites.find((s) => s.id === qa.aliases.factory);
      qa.check(
        'matches-factory-finished-floor',
        Math.abs(matched.target + matched.floor - factory.position.y - 0.072) < 0.002,
        { matched, factory }
      );
      await chooseOption(
        page.getByRole('combobox', { name: 'Match level', exact: true }),
        'site:' + qa.aliases.factory
      );
      await settle(qa);
      qa.check('same-choice-settles', !(await heights(qa)).quoting, await heights(qa));
      for (const [w, h] of [
        [1280, 800],
        [844, 390],
        [390, 844],
        [320, 844],
      ]) {
        await page.setViewportSize({ width: w, height: h });
        const price = await page.getByTestId('build-regolith-price').evaluate((el) => {
          const r = el.getBoundingClientRect();
          return {
            text: el.textContent,
            visible: r.top >= 0 && r.bottom <= innerHeight,
            hit: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
          };
        });
        qa.check(
          'visible-live-regolith-price-' + w + 'x' + h,
          price.visible && price.hit && price.text.includes('Regolith required'),
          price
        );
        await capture(qa, 'height-' + w + 'x' + h);
      }
      await page.setViewportSize(
        qa.touch ? { width: 390, height: 844 } : { width: 1280, height: 800 }
      );
      const before = await qa.state(),
        paidBefore = await observedRegolith(qa),
        displayed = await heights(qa);
      qa.log('visible-placement-price', {
        text: await ui.getByTestId('world-place').locator('..').innerText(),
        height: await heights(qa),
      });
      await activate(ui.getByTestId('world-place'));
      const after = await qa.waitFor((s) => s.sites.length > before.sites.length);
      const placed = after.sites.find((s) => !before.sites.some((b) => b.id === s.id));
      qa.aliases.refinery = placed.id;
      qa.check(
        'paid-height-is-preview-height',
        Math.abs(placed.position.y - matched.target) < 0.002,
        { matched, placed }
      );
      await verifyGrade(qa, 'refinery', 'paid-height-grade');
      const paidAfter = await observedRegolith(qa);
      qa.check(
        'one-payment-matches-live-regolith-quote',
        paidBefore.total - paidAfter.total === 5 + displayed.needed - displayed.yield,
        { displayed, before: paidBefore, after: paidAfter }
      );
      await prepare(qa, 'storage_depot_01', -2, 23);
      const repeat = await heights(qa);
      qa.check(
        'repeat-preserves-finished-level',
        Math.abs(repeat.target + repeat.floor - matched.target - matched.floor) < 0.002,
        { matched, repeat }
      );
      const gradeReference = await page.evaluate(() =>
        window
          .__colonyStores()
          .get('build-height')
          .references.find((r) => r.id.startsWith('grade:'))
      );
      qa.check('paid-graded-area-offered-as-level', !!gradeReference, gradeReference);
      await chooseOption(
        page.getByRole('combobox', { name: 'Match level', exact: true }),
        gradeReference.id
      );
      await settle(qa);
      const gradeMatch = await heights(qa);
      qa.check(
        'matches-paid-graded-area-without-spending',
        Math.abs(gradeMatch.target + gradeMatch.floor - gradeReference.point.y) < 0.002 &&
          (await observedRegolith(qa)).total === paidAfter.total,
        { gradeReference, gradeMatch }
      );
      await capture(qa, 'matched-graded-area');
      await chooseOption(
        page.getByRole('combobox', { name: 'Match level', exact: true }),
        'ground'
      );
      await settle(qa);
      qa.check(
        'ground-restores-following',
        Math.abs((await heights(qa)).target - (await heights(qa)).ground) < 0.002,
        await heights(qa)
      );
      await capture(qa, 'ground-following-correction');
      // Keep independent surfaces observable in one bounded admission. Any
      // failure remains a failed report and is rethrown after reload evidence.
      for (const [name, trial] of [
        ['pipe', pipeTrial],
        ['conveyor', beltTrial],
        ['move', moveHeightTrial],
        ['tall', tallAndSuitTrial],
        ['suit', suitTrial],
      ]) {
        try {
          await trial(qa);
        } catch (error) {
          featureFailures.push({ name, error: String(error) });
          qa.log('independent-trial-failed', { name, error: String(error) });
          await capture(qa, 'failed-' + name).catch(() => {});
          try {
            if (await page.locator('[data-elevating]').count()) await page.keyboard.press('Escape');
            await page.mouse.up();
            if (qa.touch) {
              const release = await page.context().newCDPSession(page);
              try {
                try {
                  await release.send('Input.dispatchTouchEvent', {
                    type: 'touchEnd',
                    touchPoints: [],
                  });
                } catch (error) {
                  if (!String(error).includes('Must send a TouchStart')) throw error;
                }
              } finally {
                await release.detach();
              }
            }
            const world = page.getByTestId('world-build-view');
            if (await world.isVisible()) {
              const cancel = world.getByRole('button', { name: 'Cancel move', exact: true });
              if (await cancel.isVisible()) await activate(cancel);
              await activate(world.getByRole('button', { name: 'Manage', exact: true }));
            } else {
              const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
              if (await cancel.isVisible()) await activate(cancel);
              await qa.world();
            }
            qa.log('independent-trial-recovery', {
              name,
              input: 'release pointer and use Cancel/Manage',
            });
          } catch (recovery) {
            featureFailures.push({ name: name + ' recovery', error: String(recovery) });
          }
        }
      }
      await qa.walk();
      await qa.view('orbit');
      await capture(qa, 'paid-oblique');
      try {
        qa.check('height-editing-has-no-runtime-errors', runtimeErrors.length === 0, runtimeErrors);
      } catch (error) {
        featureFailures.push({ name: 'runtime', error: String(error) });
      }
      qa.log('height-trial-inputs', {
        trustedClicks: await clicks.count(),
        trustedPointerReleases: await inputs.count(),
        device: qa.touch ? 'touch emulation plus picker clicks' : 'desktop mouse',
        separate:
          '2 height drags (one Escape cancel), numeric typing, viewport setup, Escape and held F/N keys; any suit look gesture is logged separately',
      });
      await inputs.stop();
      await clicks.stop();
    },
    async afterReload(qa, before, after) {
      const check = (name, passed, observed) => {
        try {
          qa.check(name, passed, observed);
        } catch (error) {
          featureFailures.push({ name, error: String(error) });
        }
      };
      check('height-reload-has-no-runtime-errors', runtimeErrors.length === 0, runtimeErrors);
      const id = qa.aliases.refinery,
        prior = before.sites.find((s) => s.id === id),
        site = after.sites.find((s) => s.id === id);
      check(
        'chosen-height-survives-reload',
        !!prior && !!site && Math.abs(prior.position.y - site.position.y) < 0.001,
        { before: prior, after: site }
      );
      try {
        await verifyGrade(qa, 'refinery', 'reloaded-height-grade');
      } catch (error) {
        featureFailures.push({ name: 'reloaded grade', error: String(error) });
      }
      const old = before.production.lines.find((l) => l.kind === 'pipe'),
        line = after.production.lines.find((l) => l.id === old?.id);
      const oldBelt = before.production.lines.find((l) => l.kind === 'belt'),
        newBelt = after.production.lines.find((l) => l.id === oldBelt?.id);
      check(
        'raised-conveyor-height-survives-reload',
        !!oldBelt && !!newBelt && JSON.stringify(newBelt.bends) === JSON.stringify(oldBelt.bends),
        { oldBelt, newBelt }
      );
      check(
        'raised-pipe-height-survives-reload',
        !!old && !!line && JSON.stringify(line.bends) === JSON.stringify(old.bends),
        { old, line }
      );
      if (featureFailures.length)
        throw Error('Independent feature failures: ' + JSON.stringify(featureFailures));
    },
  };
}
