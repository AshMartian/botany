import fs from 'node:fs/promises';
import path from 'node:path';
import { factoryUi } from './shared-factory-ui.mjs';

// Continue the retained underpowered save. No new buildings, fuel or grants.
export default {
  mode: 'fixture',
  timeout: 180000,
  hypothesis:
    'Existing conveyor rate and station power readouts explain weather-limited transport; a loaded parcel progresses while power remains available.',
  async run(qa) {
    if (!qa.resumed)
      throw Error('Use the retained shared-desktop-01 failure save and prior report');
    const ui = await factoryUi(qa);
    let observed = await qa.state();
    let parcel = observed.production.conveyorParcels.find((p) => p.to === qa.aliases.factory6);
    if (!parcel) {
      await ui.queue('factory6', 'craft_rotor_blade', 1);
      observed = await qa.waitFor((s) =>
        s.production.conveyorParcels.some((p) => p.to === qa.aliases.factory6)
      );
      parcel = observed.production.conveyorParcels.find((p) => p.to === qa.aliases.factory6);
    }
    // Follow an actual moving parcel into a multi-outlet Auto junction. Singletons
    // intentionally have no branch control, and an idle fork explains its wait.
    const movingFork = (s) =>
      s.production.conveyorParcels
        .map((p) => s.production.lines.find((l) => l.id === p.path[p.leg]))
        .find(
          (l) =>
            l?.auto &&
            l.drive > 0 &&
            s.production.lines.filter(
              (other) => other.from === l.from && other.kind === 'belt' && other.auto
            ).length > 1
        );
    observed = await qa.waitFor((s) => !!movingFork(s), 120000);
    const liveLine = movingFork(observed),
      from = liveLine.from;
    const world = await qa.world();
    if (await ui.panel.isVisible())
      await qa.activate(
        ui.panel.getByRole('button', { name: 'Close building inspector', exact: true })
      );
    await qa.activate(world.getByRole('button', { name: 'Manage', exact: true }));
    const pin = world.locator('[data-pin=' + JSON.stringify(from) + ']');
    let ready = false;
    for (let n = 0; n < 12; n++) {
      try {
        await pin.focus({ timeout: 500 });
        await pin.click({ trial: true, timeout: 500 });
        ready = true;
        break;
      } catch {
        await qa.activate(world.getByRole('button', { name: 'Zoom out', exact: true }));
      }
    }
    if (!ready) throw Error('Cannot reach the live conveyor junction through normal controls');
    const building = observed.sites.some((s) => s.id === from);
    let fitting;
    if (building) {
      await qa.inspect(from);
      await qa.activate(ui.panel.getByRole('tab', { name: 'Connections', exact: true }));
      fitting = ui.panel;
    } else {
      await qa.activate(pin);
      fitting = pageRegion(qa.page);
    }
    await fitting.waitFor({ state: 'visible' });
    const reading = await qa.page.evaluate(() => {
      const p = window.__colonyStores().get('machine').powerDispatch;
      return {
        gridEfficiency: p.gridEfficiency,
        generatedKw: p.generatedKw,
        demandKw: p.demandKw,
        consumedKw: p.consumedKw,
      };
    });
    const text = await fitting
      .locator('[data-outlet=' + JSON.stringify(liveLine.id) + '] output')
      .innerText();
    qa.check(
      'live-branch-rate-displayed',
      /([1-9][0-9]*|0\.[0-9]*[1-9])[0-9.]* items\/min/.test(text) ||
        (reading.gridEfficiency <= 0 && text.includes('Belt unpowered')),
      { text, line: liveLine, power: reading }
    );
    await fs.writeFile(path.join(qa.out, 'power-reading.json'), JSON.stringify(reading, null, 2));
    await qa.checkpoint('underpowered-live-branch-rate');
    const before = await qa.state();
    parcel = before.production.conveyorParcels.find((p) => p.to === qa.aliases.factory6);
    await qa.page.waitForTimeout(15000);
    const after = await qa.state(),
      next = after.production.conveyorParcels.find((p) => p.id === parcel?.id);
    const power = await qa.page.evaluate(
      () => window.__colonyStores().get('machine').powerDispatch.gridEfficiency
    );
    const progressed = !parcel || !next || next.leg > parcel.leg || next.progress > parcel.progress;
    qa.check('loaded-route-progress-or-current-power-loss', progressed || power <= 0, {
      before: parcel,
      after: next,
      power,
    });
    if (!building) await qa.activate(fitting.getByRole('button', { name: 'Back', exact: true }));
    await ui.task('factory6', 'orders');
    const stationPower = ui.panel.locator('[aria-label="Station power"]:visible');
    await stationPower.scrollIntoViewIfNeeded();
    qa.log('read-power-section', { scroll: 'control revealed within inspector' });
    await ui.capture('underpowered-station-power-capacity');
    const stationText = await stationPower.innerText();
    qa.check(
      'capacity-distinguished-from-grid-supply',
      stationText.includes('Auxiliary capacity') &&
        (stationText.includes('% supplied') || stationText.includes('unpowered')),
      stationText
    );
    qa.note(
      'Exact-save continuation of the wind-only trial. A finite order may be queued through normal controls if its previous cargo completed during loading. No power repair, late stock grant or injected tick. The separately prepared next colony budgets dispatchable generation.'
    );
  },
};
function pageRegion(page) {
  return page.getByRole('region', { name: 'Conveyor junction', exact: true });
}
