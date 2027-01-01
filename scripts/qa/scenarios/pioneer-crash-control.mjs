import { embark } from './pioneer-flight-range.mjs';
import { observe, identity } from './pioneer-crash-recovery.mjs';
import { until } from './pioneer-flight-orbit.mjs';
import { waitShip } from './pioneer-mission.mjs';

let initial;
export default {
  mode: 'fixture',
  location: { latitude: 16.875, longitude: -106.875 },
  inventory: { iron: 3 },
  timeout: 420000,
  hypothesis:
    'At the same flat fixture site, controlled autoland after an ordinary lift produces no wreck or crater achievement and preserves the pack and ship through reload.',
  async run(qa) {
    qa.note(
      'Fixture grants only the stated location and three iron; default fuel. All flight and landing commands are player input.'
    );
    initial = await observe(qa.page);
    await qa.checkpoint('control-start');
    await embark(qa);
    await qa.page.keyboard.press('KeyZ');
    await until(qa, 'control-ascent', (s) => s.altitude > 40 && !s.landed, 30000, 120);
    await qa.page.keyboard.press('KeyX');
    await qa.page.getByRole('button', { name: 'Autoland', exact: true }).click();
    const commanded = await waitShip(qa, (s) => s.mode === 'autopilot' || !!s.error, 15000);
    qa.check('autoland-accepted', commanded.mode === 'autopilot', commanded);
    const landed = await waitShip(qa, (s) => s.landed && !s.busy, 120000);
    const after = await observe(qa.page);
    await qa.checkpoint('controlled-landing');
    qa.check(
      'controlled-no-crash',
      landed.landingOutcome === 'controlled' &&
        !after.ship.replacementPending &&
        !after.ship.craterAchievement &&
        !after.wrecks?.wrecks.length &&
        JSON.stringify(identity(after.items)) === JSON.stringify(identity(initial.items)),
      { landed, after }
    );
    await qa.page.getByRole('button', { name: 'Exit ship', exact: true }).click();
    await waitShip(qa, (s) => !s.piloting && !s.busy && s.robotVisible, 45000);
    await qa.checkpoint('control-exit');
  },
  async afterReload(qa) {
    const after = await observe(qa.page);
    await qa.checkpoint('control-reload');
    qa.check(
      'control-persisted',
      !after.ship.replacementPending &&
        !after.ship.craterAchievement &&
        !after.wrecks?.wrecks.length &&
        JSON.stringify(identity(after.items)) === JSON.stringify(identity(initial.items)),
      after
    );
  },
};
