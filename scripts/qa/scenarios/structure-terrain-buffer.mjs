import { chooseOption } from '../ui-select.mjs';
import { exerciseExpandedMove, observedRegolith } from './factory-move.mjs';
import { uiAuditHelper } from '../ui-audit-helper.mjs';
import path from 'node:path';

async function readGrade(page, id) {
  return page.evaluate(async (siteId) => {
    const stores = window.__colonyStores();
    const site = stores.get('building').placedBuildings.find((s) => s.id === siteId);
    const { BuildRegistry } = await import('/src/models/building/BuildRegistry.ts');
    const { factoryFootprint } = await import('/src/models/building/FactoryLayout.ts');
    const shape = site.blueprintId === 'industrial_factory_01'
      ? factoryFootprint(stores.get('production').data.units[siteId]?.expanded)
      : undefined;
    const radius = BuildRegistry.getById(site.blueprintId).footprintRadius;
    const q = site.rotation;
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
    const spacing = 128 / 127;
    let samples = 0, border = 0, maxError = 0;
    for (const mesh of window.scene.meshes.filter((m) => m.name.startsWith('terrain_chunk_'))) {
      const p = mesh.getVerticesData('position');
      if (!p) continue;
      for (let i = 0; i < Math.min(p.length, 128 * 128 * 3); i += 3) {
        const dx = p[i] + mesh.position.x - site.position.x;
        const dz = p[i + 2] + mesh.position.z - site.position.z;
        const x = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        const z = dx * Math.sin(yaw) + dz * Math.cos(yaw);
        const inside = shape
          ? Math.abs(x) <= shape.width / 2 && Math.abs(z) <= shape.depth / 2
          : Math.hypot(x, z) <= radius;
        const buffered = shape
          ? Math.abs(x) <= shape.width / 2 + spacing && Math.abs(z) <= shape.depth / 2 + spacing
          : Math.hypot(x, z) <= radius + spacing;
        if (!buffered) continue;
        samples++;
        if (!inside) border++;
        maxError = Math.max(maxError, Math.abs(p[i + 1] + mesh.position.y - site.position.y));
      }
    }
    const probes = [];
    const points = shape
      ? [-shape.width / 2, 0, shape.width / 2].flatMap((x) => [-shape.depth / 2, 0, shape.depth / 2].map((z) => [x, z]))
      : [[0, 0], ...Array.from({ length: 8 }, (_, i) => [radius * Math.cos(i * Math.PI / 4), radius * Math.sin(i * Math.PI / 4)])];
    for (const [x, z] of points) {
      const hit = window.terrainManager.sampleHeightAtEngine(
        site.position.x + x * Math.cos(yaw) + z * Math.sin(yaw),
        site.position.z + z * Math.cos(yaw) - x * Math.sin(yaw)
      );
      probes.push(hit ? Math.abs(hit.y - site.position.y) : null);
    }
    return { id: siteId, shape, yaw, samples, border, maxError, probes, position: site.position };
  }, id);
}
export async function verifyGrade(qa, name, label) {
  const result = await readGrade(qa.page, qa.aliases[name]);
  qa.check(label + '-flat-footprint-and-border',
    result.samples > 8 && result.border > 8 && result.maxError < 0.001, result);
  qa.check(label + '-floor-edge-interpolation',
    result.probes.length === 9 && result.probes.every((n) => n !== null && n < 0.001), result.probes);
  await qa.checkpoint(label);
  return result;
}

export default function scenario(options = {}) {
  const rotated = options.variant === 'rotated';
  return {
    mode: 'fixture',
    timeout: 300000,
    hypothesis: 'Paid structure placement and adjoining factory sections level the full physical footprint plus a surrounding grid-point border, and preserve those heights after reload.',
    location: { latitude: 16.875, longitude: -106.875 },
    inventory: { iron: 64, wire: 32, power_core: 8, regolith: 128 },
    layout: [],
    async run(qa) {
      const { page, activate } = qa;
      const { countUiClicks } = await uiAuditHelper();
      await qa.view('overview');
      const world = await qa.world();
      for (let i = 0; i < 2; i++)
        await world.getByRole('button', { name: 'Zoom out', exact: true }).click();
      qa.log('placement-camera-setup', { zoomOutClicks: 2 });
      if (!qa.aliases.factory) {
        const placementClicks = await countUiClicks(page, qa.touch);
        await qa.place('industrial_factory_01', { name: 'factory', x: 0, z: 12, turns: rotated ? 3 : 0 });
        qa.log('factory-placement-input-count', { clicks: await placementClicks.count(), input: qa.touch ? 'touchend' : 'click', rotationSteps: rotated ? 3 : 0 });
        await placementClicks.stop();
      } else {
        const retained = await qa.state();
        const unit = retained.production.units[qa.aliases.factory];
        qa.check('retained-paid-factory-before-expansion', qa.resumed && !unit?.expanded && !(unit?.bays ?? []).some(Boolean), { id: qa.aliases.factory, unit });
      }
      await verifyGrade(qa, 'factory', 'paid-factory');
      await qa.place('replicator_01', { name: 'processor', x: -8, z: -8 });
      await verifyGrade(qa, 'processor', 'paid-processor');
      const ui = await qa.inspect('factory');
      if (!(await page.getByTestId('factory-routing').isVisible())) await activate(ui.getByTestId('open-factory-routing'));
      await chooseOption(page.getByRole('combobox', { name: 'Factory task', exact: true }), 'layout');
      for (const bays of [8, 16]) {
        const costs = await page.locator('.expansion .cost').allTextContents();
        const before = await qa.state();
        const funds = await observedRegolith(qa);
        const fill = Number(costs.find((s) => s.trim().startsWith('Regolith'))?.match(/\/\s*(\d+)/)?.[1] ?? 0);
        const returns = Number((await page.locator('.expansion').innerText()).match(/Leveling returns\s+(\d+)\s+Regolith/)?.[1] ?? 0);
        const clicks = await countUiClicks(page, qa.touch);
        await activate(page.getByTestId('factory-expand'));
        await qa.waitFor((s) => s.production.units[qa.aliases.factory]?.bays?.length === bays);
        await page.getByText('Floor expanded. ' + bays + ' machine slots available.', { exact: true }).first().waitFor();
        const after = await qa.state();
        const paid = await observedRegolith(qa);
        qa.check('section-' + bays + '-matches-visible-regolith', paid.total - funds.total === returns - fill, { fill, returns, shownCosts: costs, before: funds, after: paid });
        qa.log('floor-section-input-count', { bays, clicks: await clicks.count(), input: qa.touch ? 'touchend' : 'click', costs });
        await clicks.stop();
        const qty = (state, item) => state.inventory.filter((i) => i.id === item).reduce((n, i) => n + i.quantity, 0);
        qa.check('section-' + bays + '-module-payment-once',
          qty(before, 'iron') - qty(after, 'iron') === 6 &&
          qty(before, 'wire') - qty(after, 'wire') === 3 &&
          qty(before, 'power_core') - qty(after, 'power_core') === 1,
          { before: before.inventory, after: after.inventory, shownCosts: costs });
        await verifyGrade(qa, 'factory', 'factory-' + bays + '-bays');
      }
      await activate(page.getByTestId('factory-bay-8'));
      await activate(page.getByTestId('factory-kind-press'));
      await activate(page.getByTestId('factory-install'));
      await qa.waitFor((s) => s.production.units[qa.aliases.factory]?.bays?.[8]?.kind === 'press');
      qa.check('expanded-floor-supports-next-machine', true, true);
      await qa.checkpoint('machine-on-expanded-floor');
      await exerciseExpandedMove(qa, 'processor');
      await exerciseExpandedMove(qa, 'processor', true);
      await verifyGrade(qa, 'factory', 'accepted-move-ground');
      await inspectFloorViewports(qa);
    },
    async afterReload(qa) {
      await verifyGrade(qa, 'factory', 'reloaded-factory');
      await verifyGrade(qa, 'processor', 'reloaded-processor');
      const state = await qa.state();
      qa.check('floor-and-new-machine-reload',
        state.production.units[qa.aliases.factory]?.expanded === 2 &&
        state.production.units[qa.aliases.factory]?.bays?.[8]?.kind === 'press', true);
    },
  };
}


export async function inspectFloorViewports(qa) {
  const { page, activate } = qa;
  const { captureUi } = await uiAuditHelper();
  const info = { project: { metadata: { uiAudit: true } }, outputPath: (name) => path.join(qa.out, name) };
  const ui = await qa.inspect('factory');
  if (!(await page.getByTestId('factory-routing').isVisible())) await activate(ui.getByTestId('open-factory-routing'));
  await chooseOption(page.getByRole('combobox', { name: 'Factory task', exact: true }), 'layout');
  await activate(page.getByTestId('factory-bay-8'));
  await page.waitForTimeout(300);
  for (const [name, width, height] of [
    ['desktop', 1280, 800], ['landscape', 844, 390],
    ['portrait', 390, 844], ['narrow', 320, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(180);
    await page.getByTestId('factory-expand').scrollIntoViewIfNeeded();
    const amounts = await page.locator('.expansion .cost').allTextContents();
    const button = await page.getByTestId('factory-expand').boundingBox();
    qa.check('expansion-cost-visible-' + name,
      amounts.length >= 3 && button && button.y >= 0 && button.y + button.height <= height,
      { amounts, button, width, height });
    await qa.checkpoint('factory-ground-' + name);
    await captureUi(page, info, 'floor-cost-' + name + '.png');
  }
}
