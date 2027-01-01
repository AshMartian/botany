import path from 'node:path';
import { uiAuditHelper } from '../ui-audit-helper.mjs';
export default (options = {}) => ({
  mode: 'fixture',
  hypothesis:
    'A paid rotated solar flower tracks site sunlight independently, parks through one immediate control and reopens after reload without changing identity or charging again.',
  terrain: 'flat',
  location: { latitude: 16.875, longitude: -106.875 },
  layout: [{ name: 'sibling', blueprint: 'solar_array_01', x: 5, z: 8, yaw: 0 }],
  inventory: { solar_cell: 2, wire: 2, iron: 1 },
  async run(qa) {
    const { captureUi, countUiClicks } = await uiAuditHelper();
    const info = {
      project: { metadata: { uiAudit: true } },
      outputPath: (n) => path.join(qa.out, n),
    };
    await qa.view('overview');
    const id = await qa.place('solar_array_01', { name: 'built', x: -5, z: 8, turns: 1 });
    const state = await qa.state(),
      site = state.sites.find((s) => s.id === id);
    qa.check(
      'same-cost-and-paid-once',
      site.paidMaterials?.['Photovoltaic Cell'] === 2 &&
        site.paidMaterials?.Wire === 2 &&
        site.paidMaterials?.Iron === 1,
      site.paidMaterials
    );
    qa.check('rotated-placement', Math.abs(site.rotation.y) > 0.01, site.rotation);
    await qa.view('orbit');
    await qa.checkpoint('paired-arrays');
    await qa.inspect('built');
    const inspector = qa.page.getByTestId('building-inspector');
    const read = () =>
      qa.page.evaluate(
        ({ id, sibling }) => {
          const stores = window.__colonyStores(),
            m = stores.get('machine');
          const one = (key) => {
            const head = window.scene.getTransformNodeByName('placed_' + key + '_solar_head');
            return {
              metadata: head?.metadata,
              q: head?.rotationQuaternion?.asArray(),
              world: head?.computeWorldMatrix(true).asArray(),
            };
          };
          return {
            a: one(id),
            b: one(sibling),
            generation: m.powerDispatch.generationKw.get(id),
            enabled: m.isMachineEnabled(id),
          };
        },
        { id, sibling: qa.aliases.sibling }
      );
    await qa.page.waitForFunction(
      ({ id }) =>
        window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata
          ?.solarOpening > 0.8,
      { id },
      { timeout: 45000 }
    );
    const tracked = await read();
    const normal = (m) => [m[4], m[5], m[6]];
    qa.check(
      'independent-rotations-face-same-sun',
      Math.hypot(...normal(tracked.a.world).map((v, i) => v - normal(tracked.b.world)[i])) < 0.03,
      { a: normal(tracked.a.world), b: normal(tracked.b.world) }
    );
    qa.check(
      'actual-petals-open-and-generate',
      tracked.a.metadata.solarOpening > 0.8 && tracked.generation > 0,
      tracked
    );
    await captureUi(qa.page, info, 'inspector-day.png');
    const count = await countUiClicks(qa.page, qa.touch ? 'pointerup' : false);
    await qa.activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
    await qa.page.waitForFunction(
      (id) =>
        window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata
          ?.solarOpening < 0.01,
      id,
      { timeout: 30000 }
    );
    const paused = await read();
    qa.check(
      'parked-shell-and-zero-generation',
      !paused.enabled && paused.generation === undefined && paused.a.metadata.solarOpening < 0.01,
      paused
    );
    qa.check('sibling-stays-open', paused.b.metadata.solarOpening > 0.8, paused.b);
    qa.log('park-inputs', { activations: await count.count() });
    await count.stop();
    await captureUi(qa.page, info, 'inspector-parked.png');
    await qa.checkpoint('parked-shell');
    await qa.activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
    await qa.page.waitForFunction(
      (id) =>
        window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata
          ?.solarOpening > 0.99,
      id,
      { timeout: 30000 }
    );
    const resumed = await read();
    qa.check('resume-opens-and-generates', resumed.enabled && resumed.generation > 0, resumed);
    await qa.checkpoint('resumed-tracking');
    qa.note(
      'Declared flat fixture and one seeded sibling. Second array was paid through ordinary placement. No injected ticks, weather changes or mutations after setup. Close phase transitions for weather/night have separate explicitly synthetic visual evidence.'
    );
  },
  async afterReload(qa, before, after) {
    const id = qa.aliases.built;
    qa.check(
      'same-paid-receipt-after-reload',
      JSON.stringify(before.sites.find((s) => s.id === id).paidMaterials) ===
        JSON.stringify(after.sites.find((s) => s.id === id).paidMaterials)
    );
    await qa.inspect('built');
    await qa.page.waitForFunction(
      (id) => !!window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata,
      id
    );
    qa.check(
      'restored-array-tracks',
      await qa.page.evaluate(
        (id) =>
          window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata
            .solarOpening > 0.8,
        id
      )
    );
  },
});
