import path from 'node:path';
import { uiAuditHelper } from '../ui-audit-helper.mjs';
export default (options = {}) => {
  const dawn = options.phase === 'dawn';
  return {
    mode: 'fixture',
    terrain: 'flat',
    clock: dawn ? 1150 : 420,
    hypothesis: dawn
      ? 'A sheltered solar array unfolds by itself at the real dawn and resumes generation.'
      : 'A tracking solar array shelters and cleans as the saved world clock crosses sunset without player intervention.',
    location: { latitude: 16.875, longitude: -106.875 },
    layout: [{ name: 'array', blueprint: 'solar_array_01', x: 0, z: 8, yaw: 90 }],
    timeout: 300000,
    async run(qa) {
      const { captureUi } = await uiAuditHelper();
      const info = {
        project: { metadata: { uiAudit: true } },
        outputPath: (n) => path.join(qa.out, n),
      };
      await qa.view('overview');
      await qa.view('orbit');
      await qa.inspect('array');
      const read = () =>
        qa.page.evaluate((id) => {
          const stores = window.__colonyStores(),
            m = stores.get('machine'),
            c = stores.get('colony');
          const head = window.scene.getTransformNodeByName('placed_' + id + '_solar_head');
          return {
            clock: c.data.clock,
            pose: head?.metadata,
            kw: m.powerDispatch.generationKw.get(id) ?? 0,
          };
        }, qa.aliases.array);
      const initial = await read();
      qa.log('initial-cycle-state', initial);
      qa.check(
        'trial-starts-before-boundary',
        dawn ? initial.pose.solarOpening < 0.05 : initial.pose.solarOpening > 0.2,
        initial
      );
      await captureUi(qa.page, info, 'cycle-initial.png');
      if (dawn) {
        await qa.page.waitForFunction(
          (id) =>
            window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata
              ?.solarOpening > 0.95,
          qa.aliases.array,
          { timeout: 150000 }
        );
        const opened = await read();
        qa.check(
          'dawn-opens-with-no-command',
          opened.pose.solarOpening > 0.95 && opened.kw > 0 && opened.clock > 1200,
          opened
        );
      } else {
        await qa.page.waitForFunction(
          (id) => {
            const p = window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata;
            return p?.solarOpening < 0.01 && p.solarCleaning;
          },
          qa.aliases.array,
          { timeout: 150000 }
        );
        const closed = await read();
        qa.check(
          'sunset-shelter-and-real-night-cleaning',
          closed.pose.solarOpening < 0.01 && closed.kw === 0 && closed.pose.solarCleaning,
          closed
        );
        const label = qa.page
          .getByTestId('building-inspector')
          .getByRole('tabpanel', { name: 'Operate', exact: true })
          .getByText('Night · cleaning', { exact: true });
        await label.waitFor();
        qa.check('night-cleaning-status-visible', await label.isVisible());
      }
      await captureUi(qa.page, info, 'cycle-result.png');
      await qa.checkpoint('cycle-result');
      qa.note(
        'Prepared flat fixture and initial saved clock declared before setup reload. All time during play passes through ordinary simulation; no clock replacements, weather overrides or injected ticks after setup.'
      );
    },
    async afterReload(qa) {
      await qa.inspect('array');
      await qa.page.waitForFunction(
        (id) => !!window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata,
        qa.aliases.array
      );
      const pose = await qa.page.evaluate(
        (id) => window.scene.getTransformNodeByName('placed_' + id + '_solar_head')?.metadata,
        qa.aliases.array
      );
      qa.check(
        'solar-policy-reconstructs-after-reload',
        dawn ? pose?.solarOpening > 0.95 : pose?.solarOpening < 0.01,
        pose
      );
    },
  };
};
