import path from 'node:path';
import { chooseOption } from '../ui-select.mjs';
import { uiAuditHelper } from '../ui-audit-helper.mjs';

export default function scenario() {
  return {
    mode: 'fixture',
    terrain: 'flat',
    timeout: 480000,
    hypothesis:
      'Actual shared Terr-C hardware pulls inward, exchanges attachments at a dock, stows before driving and conserves a carried load through interrupted home unloading and reload.',
    location: { latitude: 16.875, longitude: -106.875 },
    layout: [
      { name: 'power', blueprint: 'wind_turbine_01', x: -14, z: -9 },
      { name: 'power2', blueprint: 'wind_turbine_01', x: 14, z: -9 },
      { name: 'mine', blueprint: 'excavator_01', x: 0, z: 8 },
    ],
    inventory: { wire: 100, iron: 20 },
    paused: ['mine'],
    async run(qa) {
      const { page, aliases, activate, check } = qa;
      const { captureUi, countUiClicks } = await uiAuditHelper();
      const info = {
        project: { metadata: { uiAudit: true } },
        outputPath: (n) => path.join(qa.out, n),
      };
      const inspector = page.getByTestId('building-inspector');
      const world = await qa.world();
      for (const from of ['power', 'power2']) {
        await qa.tool('Wire');
        await chooseOption(
          world.getByRole('combobox', { name: 'Line source', exact: true }),
          aliases[from]
        );
        await chooseOption(
          world.getByRole('combobox', { name: 'Line destination', exact: true }),
          aliases.mine
        );
        await activate(world.getByTestId('world-connect'));
      }
      await qa.walk();
      await qa.holdKey('KeyD', 2200);
      qa.note('Normal-input sidestep clears the astronaut from the planned reverse parking area.');
      await qa.inspect('mine');
      await activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
      const count = await countUiClicks(page, qa.touch ? 'pointerup' : false);
      await activate(inspector.getByTestId('drive-terr-c'));
      const controls = page.getByTestId('terr-c-control');
      await controls.waitFor();
      await activate(controls.getByRole('tab', { name: 'Dig', exact: true }));
      const fire = page.getByTestId('arm-fire');
      const ready = (tool) =>
        page.waitForFunction(
          (tool) => {
            const button = document.querySelector('[data-testid="arm-fire"]');
            const state = window.scene.getTransformNodeByName('terr-c-boom')?.metadata;
            return (
              !!button &&
              !button.disabled &&
              state?.manualTool === tool &&
              state?.manualToolStage === 'ready'
            );
          },
          tool,
          { timeout: 45000 }
        );
      await fire.waitFor();
      await ready('bucket');
      const observe = () =>
        page.evaluate((id) => {
          const root = window.scene.getTransformNodeByName('placed_' + id + '_backhoe');
          const unit = window.__colonyStores().get('production').data.units[id];
          return {
            metadata: root?.metadata,
            hopper: window.scene.getTransformNodeByName('placed_' + id + '_root')?.metadata
              ?.terrCHopper,
            unit: structuredClone(JSON.parse(JSON.stringify(unit))),
          };
        }, aliases.mine);
      await captureUi(page, info, 'manual-ready.png');
      for (let stroke = 0; stroke < 2; stroke++) {
        if (stroke) {
          const slider = page.getByTestId('arm-heading'),
            box = await slider.boundingBox();
          const position = { x: box.width * 0.34, y: box.height / 2 };
          if (qa.touch) await slider.tap({ position });
          else await slider.click({ position });
          const heading = Number(await slider.inputValue());
          check('second-cut-uses-clear-forward-sector', heading > 90 && heading < 160, heading);
          qa.log('second-cut-heading', { heading, trustedPointer: true });
        }
        const previousReceipt = (await observe()).metadata?.manualReceipt;
        await activate(fire);
        await page.waitForTimeout(1500);
        await captureUi(page, info, 'manual-cut-' + stroke + '-contact.png');
        const samples = [];
        const until = Date.now() + 45000;
        let accepted = false;
        while (Date.now() < until) {
          const sample = await observe();
          samples.push(sample.metadata);
          accepted ||=
            !!sample.metadata?.manualReceipt && sample.metadata.manualReceipt !== previousReceipt;
          if (accepted && (await fire.isEnabled())) break;
          await page.waitForTimeout(100);
        }
        check('manual-cut-' + stroke + '-receipted', accepted, samples);
        check('manual-cut-' + stroke + '-returned-ready', await fire.isEnabled());
        qa.log('manual-motion-samples-' + stroke, samples);
        await qa.checkpoint('manual-cut-' + stroke + '-complete');
      }
      await activate(page.getByTestId('arm-bore'));
      await ready('drill');
      await activate(page.getByRole('button', { name: /High view/ }).first());
      await page.waitForTimeout(600);
      await captureUi(page, info, 'manual-drill-ready.png');
      const beforeDrill = (await qa.state()).production.excavation.removedVolume;
      await activate(fire);
      await qa.waitFor((state) => state.production.excavation.removedVolume > beforeDrill, 45000);
      await ready('drill');
      await captureUi(page, info, 'manual-drill-fired.png');
      const parkingSamples = [];
      const recordParking = setInterval(async () => {
        try {
          parkingSamples.push((await observe()).metadata);
        } catch {
          /* runner retains page errors */
        }
      }, 100);
      try {
        await activate(controls.getByRole('tab', { name: 'Tracks', exact: true }));
        await captureUi(page, info, 'manual-drill-securing.png');
        await page.getByTestId('arm-fire').waitFor({ state: 'hidden' });
      } finally {
        clearInterval(recordParking);
      }
      qa.log('fired-drill-parking', parkingSamples);
      check(
        'fired-drill-parked-before-mode-switch',
        (await observe()).metadata?.toolStage === 'travel'
      );
      await captureUi(page, info, 'fired-drill-stowed-for-tracks.png');
      await activate(controls.getByRole('tab', { name: 'Dig', exact: true }));
      await fire.waitFor();
      await activate(page.getByTestId('arm-bucket'));
      await ready('bucket');
      await captureUi(page, info, 'manual-bucket-returned.png');
      check(
        'same-shared-arm-survives-tool-exchanges',
        await page.evaluate(
          (id) => window.scene.getTransformNodeByName('placed_' + id + '_backhoe')?.isEnabled(),
          aliases.mine
        )
      );
      qa.log('manual-inputs', {
        activations: await count.count(),
        setupExcluded: true,
        keyboard: 'none; heading uses native slider pointer; waits separate',
      });
      await count.stop();
      if (qa.touch) {
        await activate(controls.getByTestId('terr-c-drive-off'));
        await controls.waitFor({ state: 'hidden' });
        await inspector.waitFor({ state: 'visible' });
        await activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
        await qa.checkpoint('touch-after-control');
        qa.note(
          'Trusted touch manual control fixture; no paid machine construction or mine progression claim.'
        );
        return;
      }
      await activate(controls.getByRole('tab', { name: 'Tracks', exact: true }));
      await page.waitForFunction(
        (id) =>
          window.scene.getTransformNodeByName('placed_' + id + '_backhoe')?.metadata?.toolStage ===
          'travel',
        aliases.mine,
        { timeout: 45000 }
      );
      await page.locator('#canvas').focus();
      await qa.holdKey('KeyA', 1100);
      await qa.holdKey('KeyW', 2800);
      await qa.holdKey('Space', 400);
      await page.keyboard.press('Escape');
      qa.log('drive-exit', { keyboard: 'Escape', pointer: 0 });
      await controls.waitFor({ state: 'hidden' });
      const moved = await qa.waitFor((s) => !!s.production.units[aliases.mine]?.terrC);
      const local = moved.production.units[aliases.mine].terrC;
      check(
        'normal-driving-records-a-work-trip',
        Math.hypot(local.work.x - local.trail[0].x, local.work.z - local.trail[0].z) > 2,
        local
      );
      await qa.inspect('mine');
      await captureUi(page, info, 'autonomous-work-and-home.png');
      const samples = [];
      let sawStow = false,
        previous;
      const until = Date.now() + 180000;
      while (Date.now() < until) {
        const sample = await observe(),
          u = sample.unit;
        samples.push({
          at: Date.now(),
          metadata: sample.metadata,
          local: u.terrC,
          stock: u.stock,
          status: u.status,
        });
        if (u.terrC?.phase === 'return' && u.terrC.stowRemaining > 0) {
          if (previous?.phase === 'return' && previous.stowRemaining > 0) {
            check(
              'stow-gate-prevents-authoritative-travel',
              JSON.stringify(previous.position) === JSON.stringify(u.terrC.position),
              u.terrC
            );
          }
          sawStow = true;
        }
        if (u.terrC?.unloading?.elapsed >= 1) {
          await activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
          break;
        }
        previous = u.terrC;
        await page.waitForTimeout(150);
      }
      qa.log('autonomous-trip-samples', samples);
      check('observed-stow-before-travel', sawStow);
      const frozen = await qa.state(),
        u = frozen.production.units[aliases.mine];
      check(
        'paused-during-physical-unload',
        !!u.terrC?.unloading && u.terrC.unloading.elapsed < 3,
        u
      );
      await captureUi(page, info, 'paused-unload.png');
      await page.waitForTimeout(100);
      const heldVisual = (await observe()).hopper;
      await page.waitForTimeout(1100);
      const pausedVisual = (await observe()).hopper;
      check(
        'paused-hopper-stops-visible-discharge',
        !!pausedVisual &&
          !pausedVisual.pouring &&
          pausedVisual.elapsed === heldVisual.elapsed &&
          pausedVisual.visualAmount === heldVisual.visualAmount,
        { before: heldVisual, after: pausedVisual }
      );
      for (const name of ['power', 'power2']) {
        await qa.inspect(name);
        await activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
      }
      await qa.inspect('mine');
      await activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
      const before = JSON.stringify((await qa.state()).production.units[aliases.mine].terrC);
      await page.waitForTimeout(2500);
      check(
        'power-loss-holds-unload-custody',
        JSON.stringify((await qa.state()).production.units[aliases.mine].terrC) === before
      );
      await qa.checkpoint('unpowered-unload-reload-point');
      qa.note(
        'Declared flat feature fixture; all motion, wire payment, controls, cuts and unloading after setup use normal inputs. Full/partial lift capacity has separate unit coverage; not a fresh-save strategy or physical-device FPS claim.'
      );
    },
    async afterReload(qa, before, after) {
      const id = qa.aliases.mine,
        prior = before.production.units[id],
        current = after.production.units[id];
      qa.check(
        'reload-retains-unload-quantity-and-clock',
        JSON.stringify(prior.terrC) === JSON.stringify(current.terrC),
        current.terrC
      );
      qa.check(
        'reload-retains-home-output',
        JSON.stringify(prior.stock) === JSON.stringify(current.stock)
      );
      if (qa.touch) return;
      const inspector = qa.page.getByTestId('building-inspector');
      for (const name of ['power', 'power2']) {
        await qa.inspect(name);
        await qa.activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
      }
      await qa.inspect('mine');
      const transferred = await qa.waitFor(
        (s) => s.production.units[id].terrC?.phase === 'outbound',
        45000
      );
      const u = transferred.production.units[id];
      const size = (s) => Object.values(s.stock).reduce((a, b) => a + b, 0);
      qa.check('unload-commits-exactly-once', size(u) === size(prior) + 1 && !u.terrC.cargo, {
        before: prior,
        after: u,
      });
      await qa.checkpoint('resumed-unload-committed');
      await qa.waitFor((s) => s.production.units[id].terrC?.phase === 'working', 60000);
      await qa.inspect('mine');
      await qa.activate(inspector.getByTestId('drive-terr-c'));
      const controls = qa.page.getByTestId('terr-c-control');
      await qa.activate(controls.getByRole('tab', { name: 'Dig', exact: true }));
      const fire = qa.page.getByTestId('arm-fire');
      await qa.page.waitForFunction(
        () => {
          const button = document.querySelector('[data-testid="arm-fire"]');
          return !!button && !button.disabled;
        },
        null,
        { timeout: 45000 }
      );
      const slider = qa.page.getByTestId('arm-heading'),
        box = await slider.boundingBox();
      await slider.click({ position: { x: box.width * 0.836, y: box.height / 2 } });
      const chosenHeading = await slider.inputValue();
      const chosenInputs = await controls
        .locator('input')
        .evaluateAll((inputs) => inputs.map((i) => ({ type: i.type, value: i.value })));
      await qa.activate(fire);
      await qa.waitFor(
        (s) =>
          s.production.units[id].terrC?.phase === 'return' && !!s.production.units[id].terrC.cargo,
        45000
      );
      await qa.checkpoint('new-manual-load-hauls-with-dig-open');
      await qa.waitFor((s) => s.production.units[id].terrC?.unloading?.elapsed >= 0.8, 60000);
      await qa.page.waitForFunction(
        (id) =>
          !!window.scene.getTransformNodeByName('placed_' + id + '_root')?.metadata?.terrCHopper
            ?.pouring,
        id,
        { timeout: 15000 }
      );
      const { captureUi: captureClose } = await uiAuditHelper();
      await captureClose(
        qa.page,
        { project: { metadata: { uiAudit: true } }, outputPath: (n) => path.join(qa.out, n) },
        'close-normal-hopper-unload.png'
      );
      await qa.waitFor((s) => s.production.units[id].terrC?.phase === 'working', 90000);
      await qa.page.waitForFunction(
        () => {
          const button = document.querySelector('[data-testid="arm-fire"]');
          return !!button && !button.disabled;
        },
        null,
        { timeout: 45000 }
      );
      const returned = (await qa.state()).production.units[id];
      const returnedInputs = await controls
        .locator('input')
        .evaluateAll((inputs) => inputs.map((i) => ({ type: i.type, value: i.value })));
      qa.check(
        'open-dig-preserves-selected-sector-and-settings',
        (await slider.inputValue()) === chosenHeading &&
          JSON.stringify(chosenInputs) === JSON.stringify(returnedInputs),
        { chosenHeading, chosenInputs, returnedInputs }
      );
      qa.check(
        'open-dig-recovers-after-complete-haul',
        (await fire.isEnabled()) && size(returned) === size(u) + 1 && !returned.terrC.cargo,
        returned
      );
      await qa.activate(qa.page.getByRole('button', { name: /High view/ }).first());
      await qa.page.waitForTimeout(600);
      const { captureUi } = await uiAuditHelper();
      await captureUi(
        qa.page,
        { project: { metadata: { uiAudit: true } }, outputPath: (n) => path.join(qa.out, n) },
        'returned-work-ready.png'
      );
      await qa.page.keyboard.press('Escape');
      await controls.waitFor({ state: 'hidden' });
      await qa.inspect('mine');
      await qa.activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
      await qa.checkpoint('complete-return-and-reacquisition');
    },
  };
}
