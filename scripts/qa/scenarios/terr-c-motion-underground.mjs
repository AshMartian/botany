import path from 'node:path';
import { uiAuditHelper } from '../ui-audit-helper.mjs';

// Diagnostic observation only: no player/body/terrain/save/clock changes.
// Preserve the real roof and walls; look along the prepared graded corridor.
async function diagnosticView(qa) {
  const view = await qa.page.evaluate((id) => {
    const scene = window.scene;
    const body = scene.getTransformNodeByName('placed_' + id + '_crawler');
    const camera = scene.activeCamera;
    const disabledLayers = new Set();
    const update = () => {
      if (body.isDisposed() || camera.isDisposed() || scene.activeCamera !== camera) return;
      const point = body.computeWorldMatrix(true).getTranslation();
      const target = point.clone();
      target.y += 3.4;
      const eye = point.clone();
      eye.x += 3;
      eye.y += 6.2;
      eye.z -= 12;
      if (typeof camera.setPosition === 'function') {
        camera.setTarget(target);
        camera.setPosition(eye);
      } else {
        camera.position.copyFrom(eye);
        camera.setTarget(target);
      }
      // SelectionOutlineLayer is not HighlightLayer. Suppress only render
      // cues, including any recreated selection layer, while keeping picking.
      for (const layer of scene.effectLayers ?? []) {
        const kind = layer.getClassName();
        if (
          layer.name === 'drone-outline' ||
          kind === 'SelectionOutlineLayer' ||
          kind === 'HighlightLayer'
        ) {
          layer.isEnabled = false;
          disabledLayers.add(layer.name + ':' + kind);
        }
      }
    };
    // Keep this diagnostic observation on the moving steel, independently of
    // the inspector's original surface focus. One observer per private scene.
    scene.metadata ??= {};
    const previous = scene.metadata.terrCMotionDiagnosticObserver;
    if (previous) scene.onBeforeRenderObservable.remove(previous);
    scene.metadata.terrCMotionDiagnosticObserver = scene.onBeforeRenderObservable.add(update);
    update();
    const point = body.computeWorldMatrix(true).getTranslation();
    const target = point.clone();
    target.y += 3.4;
    let outlines = 0;
    for (const mesh of scene.meshes) {
      if (mesh.renderOutline || mesh.renderOverlay) outlines++;
      mesh.renderOutline = false;
      mesh.renderOverlay = false;
    }
    return {
      kind: 'declared diagnostic live-colony camera; not normal player camera acceptance',
      eye: camera.position.asArray(),
      target: target.asArray(),
      body: point.asArray(),
      outlines,
      disabledLayers: [...disabledLayers],
      activeSelectionLayers: (scene.effectLayers ?? []).filter(
        (layer) =>
          (layer.name === 'drone-outline' || layer.getClassName() === 'SelectionOutlineLayer') &&
          layer.isEnabled
      ).length,
      terrainHidden: false,
      preserve: 'terrain,collision,navigation,picking,clock,save,inventory,player',
    };
  }, qa.aliases.mine);
  qa.log('diagnostic-underground-view', view);
  qa.check('diagnostic-selection-layer-is-render-disabled', view.activeSelectionLayers === 0, view);
}

export default {
  mode: 'fixture',
  terrain: 'flat',
  timeout: 240000,
  hypothesis:
    'A declared prepared underground corridor conserves its seeded hopper through powered stowing, landing docking, interrupted lift discharge, return and reload using normal controls.',
  async run(qa) {
    if (!qa.resumed)
      throw Error(
        'Use the separately prepared underground save and its prior-report; this scenario grants nothing during play.'
      );
    qa.note(
      'OFFLINE PREPARED FIXTURE: copied r10 paid-lift colony with the same declared constant RAW terrain; authored saved excavation corridor to first32m spiral landing (~9.28m below original surface,8.2m clearance), advanced rig to35m, seeded8 hopper regolith and commissioned an additional lift section. This is animation/custody evidence, not funded underground progression. Original save untouched. The separately named daylight observation variant sets clock20 before loading; no clock changes occur during play. Preparation/provenance: /mnt/sammy/qa/terr-c-motion/underground-fixture/.'
    );
    const { page, aliases, activate, check } = qa;
    const { captureUi } = await uiAuditHelper();
    const info = {
      project: { metadata: { uiAudit: true } },
      outputPath: (name) => path.join(qa.out, name),
    };
    const inspector = page.getByTestId('building-inspector');
    const read = () =>
      page.evaluate((id) => {
        const p = window.__colonyStores().get('production').data;
        const u = p.units[id],
          root = window.scene.getTransformNodeByName('placed_' + id + '_root');
        const total = Object.values(p.units).reduce(
          (n, x) =>
            n +
            (x.stock?.regolith ?? 0) +
            (x.terrC?.hopper?.regolith ?? 0) +
            (x.mine?.lift?.parcels ?? [])
              .filter((p) => p.item === 'regolith')
              .reduce((n, p) => n + p.amount, 0),
          0
        );
        return {
          unit: JSON.parse(JSON.stringify(u)),
          pose: window.scene
            .getTransformNodeByName('placed_' + id + '_crawler')
            ?.computeWorldMatrix(true)
            .getTranslation()
            .asArray(),
          homePose: window.scene
            .getTransformNodeByName('placed_' + id + '_root_home_dock')
            ?.computeWorldMatrix(true)
            .getTranslation()
            .asArray(),
          hopper: root?.metadata?.terrCHopper,
          total,
          receiver: window.scene
            .getTransformNodeByName('placed_' + id + '_root_landing_dock')
            ?.position.asArray(),
          volumetricMeshes: window.scene.meshes.filter((m) => m.metadata?.volumetricTerrain).length,
        };
      }, aliases.mine);
    await qa.view('overview');
    await qa.view('orbit');
    await qa.inspect('mine');
    const initial = await read();
    check(
      'declared-underground-start',
      initial.unit.terrC?.position.y < initial.unit.quarryPlan.surfaceY - 8 &&
        initial.unit.terrC.hopper.regolith === 8 &&
        initial.pose?.[1] < initial.homePose?.[1] - 8 &&
        initial.volumetricMeshes > 0,
      initial
    );
    await captureUi(page, info, 'underground-exterior-paused.png');
    await diagnosticView(qa);
    await qa.checkpoint('prepared-underground-colony');
    await captureUi(page, info, 'underground-entry.png');
    await activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
    const samples = [];
    for (let i = 0; i < 20; i++) {
      const x = await read();
      samples.push(x);
      if (x.unit.terrC?.unloading) break;
      await page.waitForTimeout(200);
    }
    qa.log('departure-samples', { samples });
    check(
      'underground-stow-observed',
      samples.some((x) => (x.unit.terrC?.stowRemaining ?? 0) > 0),
      samples
    );
    await page.waitForFunction(
      (id) =>
        (window.__colonyStores().get('production').data.units[id]?.terrC?.unloading?.elapsed ?? 0) >
        0,
      { id: aliases.mine }.id,
      { timeout: 45000 }
    );
    const docked = await read();
    check(
      'real-landing-unload',
      docked.unit.terrC.unloading.destination === 'lift' && docked.receiver?.length === 3,
      docked
    );
    check('no-early-hopper-award', docked.total === initial.total, docked);
    await page.waitForFunction(
      (id) =>
        !!window.scene.getTransformNodeByName('placed_' + id + '_root')?.metadata?.terrCHopper
          ?.pouring,
      aliases.mine,
      { timeout: 15000 }
    );
    await page.screenshot({ path: path.join(qa.out, 'landing-active-discharge.png') });
    await activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
    const paused = await read();
    check(
      'paused-during-live-landing-discharge',
      !!paused.unit.terrC?.unloading && paused.unit.terrC?.hopper?.regolith === 8,
      paused
    );
    await captureUi(page, info, 'landing-unload-paused.png');
    await page.waitForTimeout(1400);
    const held = await read();
    check(
      'paused-underground-custody',
      JSON.stringify(held.unit.terrC) === JSON.stringify(paused.unit.terrC) &&
        held.total === initial.total,
      { paused, held }
    );
    check('paused-landing-no-pour', !held.hopper?.pouring, held.hopper);
    await qa.checkpoint('paused-underground-reload-point');
  },
  async afterReload(qa, before, after) {
    const { page, aliases, activate, check } = qa;
    const { captureUi } = await uiAuditHelper();
    const info = {
      project: { metadata: { uiAudit: true } },
      outputPath: (n) => path.join(qa.out, n),
    };
    const inspector = page.getByTestId('building-inspector');
    const read = () =>
      page.evaluate((id) => {
        const p = window.__colonyStores().get('production').data;
        const u = p.units[id],
          root = window.scene.getTransformNodeByName('placed_' + id + '_root');
        const total = Object.values(p.units).reduce(
          (n, x) =>
            n +
            (x.stock?.regolith ?? 0) +
            (x.terrC?.hopper?.regolith ?? 0) +
            (x.mine?.lift?.parcels ?? [])
              .filter((p) => p.item === 'regolith')
              .reduce((n, p) => n + p.amount, 0),
          0
        );
        return {
          unit: JSON.parse(JSON.stringify(u)),
          pose: window.scene
            .getTransformNodeByName('placed_' + id + '_crawler')
            ?.computeWorldMatrix(true)
            .getTranslation()
            .asArray(),
          homePose: window.scene
            .getTransformNodeByName('placed_' + id + '_root_home_dock')
            ?.computeWorldMatrix(true)
            .getTranslation()
            .asArray(),
          hopper: root?.metadata?.terrCHopper,
          total,
          receiver: window.scene
            .getTransformNodeByName('placed_' + id + '_root_landing_dock')
            ?.position.asArray(),
          volumetricMeshes: window.scene.meshes.filter((m) => m.metadata?.volumetricTerrain).length,
        };
      }, aliases.mine);
    const paused = { unit: before.production.units[aliases.mine] };
    const initial = {
      total: Object.values(before.production.units).reduce(
        (n, x) =>
          n +
          (x.stock?.regolith ?? 0) +
          (x.terrC?.hopper?.regolith ?? 0) +
          (x.mine?.lift?.parcels ?? [])
            .filter((p) => p.item === 'regolith')
            .reduce((n, p) => n + p.amount, 0),
        0
      ),
    };
    await qa.inspect('mine');
    const restored = await read();
    check(
      'underground-reload-exact-custody',
      JSON.stringify(restored.unit.terrC) === JSON.stringify(paused.unit.terrC) &&
        restored.total === initial.total,
      { paused, restored }
    );
    await diagnosticView(qa);
    await captureUi(page, info, 'landing-paused-reloaded.png');
    await activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
    await page.waitForFunction(
      (id) => window.__colonyStores().get('production').data.units[id]?.terrC?.phase === 'outbound',
      aliases.mine,
      { timeout: 45000 }
    );
    const transferred = await read();
    check(
      'single-lift-discharge-conserved',
      !transferred.unit.terrC.hopper?.regolith && transferred.total === initial.total,
      transferred
    );
    await qa.checkpoint('landing-transferred-returning');
    await page.waitForFunction(
      (id) => window.__colonyStores().get('production').data.units[id]?.terrC?.phase === 'working',
      aliases.mine,
      { timeout: 45000 }
    );
    const returned = await read();
    check(
      'returns-to-underground-work-position',
      Math.abs(returned.unit.terrC.route.position - 35) < 0.01 &&
        returned.unit.terrC.position.y < returned.unit.quarryPlan.surfaceY - 8 &&
        returned.pose?.[1] < returned.homePose?.[1] - 8,
      returned
    );
    check('no-hopper-duplication-through-return', returned.total === initial.total, returned);
    check('no-departure-shower', !returned.hopper?.pouring, returned.hopper);
    await diagnosticView(qa);
    await captureUi(page, info, 'underground-returned.png');
    const beforeCut = (await qa.state()).production.excavation.removedVolume;
    await activate(inspector.getByRole('tab', { name: 'Manage', exact: true }));
    await activate(page.getByTestId('mine-running'));
    await qa.waitFor((s) => s.production.excavation.removedVolume > beforeCut, 90000);
    const newCut = await read();
    check(
      'deploys-and-accepts-new-underground-cut',
      (await qa.state()).production.excavation.removedVolume > beforeCut,
      newCut
    );
    qa.log('newly-earned-material-separate-from-seeded-eight', {
      seededUnits: 8,
      beforeCutRemovedVolume: beforeCut,
      afterCutRemovedVolume: (await qa.state()).production.excavation.removedVolume,
      custodyAfterCut: newCut,
    });
    await captureUi(page, info, 'underground-new-cut.png');
    await activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
    await qa.checkpoint('underground-cycle-complete');
  },
};
