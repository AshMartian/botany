import { pilotCommand } from './pioneer-flight-first-click.mjs';
import { observe, sample, until, plan, close, byName } from './pioneer-flight-orbit.mjs';

let finish;
export default {
  mode: 'fixture',
  timeout: 240000,
  hypothesis:
    'Natural orbital coast increases inward speed above the completion tolerance. Circularize should then spend propellant, reduce eccentricity, regain manual zero throttle above the atmosphere and persist after reload.',
  async run(qa) {
    const { page, activate, check } = qa;
    qa.note(
      'Continue the actual retained orbital insertion. No additional setup. Wait for natural coast to carry radial speed beyond the 2 m/s tolerance.'
    );
    const start = await sample(qa, 'retained');
    check(
      'stable-orbit',
      qa.resumed &&
        start.mode === 'manual' &&
        start.f.throttle === 0 &&
        start.pe > 6000 &&
        start.ecc < 0.025,
      start
    );
    await until(qa, 'coast', (p) => p.radial < -2.6, 145000, 700);
    await plan(qa, 'circularize-plan');
    await activate(page.locator('.flight-plan summary'));
    await page.waitForTimeout(800);
    const text = await page.locator('.flight-plan').innerText();
    await sample(qa, 'estimate');
    await activate(page.locator('.flight-plan summary'));
    await page.waitForTimeout(400);
    const before = await observe(page);
    const button = byName(page, 'Circularize orbit');
    check(
      'quoted-correction',
      before.radial < -2 &&
        before.pe > 6000 &&
        Math.abs(before.fuel - start.fuel) < 1e-6 &&
        (await button.isEnabled()),
      { text, before }
    );
    const events = await pilotCommand(qa, 'executeManeuver', button, true);
    const hits = events.filter(
      (e) => e.kind === 'click' && e.trusted && e.label === 'Circularize orbit'
    );
    const calls = events.filter((e) => e.kind === 'entry' && e.args[0] === 'circularize');
    const results = events.filter((e) => e.kind === 'result');
    check(
      'one-native-correction',
      hits.length === 1 && calls.length === 1 && results.length === 1 && results[0].accepted,
      events
    );

    const engaged = await until(
      qa,
      'engaged',
      (p) => p.mode === 'autopilot' || p.fuel < before.fuel,
      9000,
      80
    );
    await sample(qa, 'correction');
    if (await page.locator('.flight-plan').isVisible()) await close(qa);
    finish = await until(qa, 'complete', (p) => p.mode === 'manual', 80000, 135);
    const { ispSeconds, dryMass, fuelMass } = finish.env.vehicle;
    const deltaV =
      ispSeconds *
      9.80665 *
      Math.log((dryMass + fuelMass * before.fuel) / (dryMass + fuelMass * finish.fuel));
    const data = { before, engaged, finish, deltaV, text, events };
    qa.log('circularization', data);
    await sample(qa, 'cutoff');
    check(
      'corrected',
      finish.pe > 6000 &&
        finish.ecc < before.ecc &&
        Math.abs(finish.radial) < 2 &&
        finish.fuel < before.fuel &&
        finish.f.throttle === 0,
      data
    );
    await plan(qa, 'new-apsides');
    await close(qa);
    await page.waitForTimeout(6200);
    const p = await sample(qa, 'coasting');
    check(
      'unpowered',
      p.mode === 'manual' &&
        p.f.throttle === 0 &&
        Math.abs(p.fuel - finish.fuel) < 1e-6 &&
        Math.abs(p.pe - finish.pe) < 1,
      p
    );
  },
  async afterReload(qa) {
    const p = await sample(qa, 'verified');
    qa.check(
      'corrected-orbit-restored',
      p.piloting &&
        p.mode === 'manual' &&
        p.f.throttle === 0 &&
        Math.abs(p.fuel - finish.fuel) < 1e-6 &&
        Math.abs(p.pe - finish.pe) < 1 &&
        Math.abs(p.ap - finish.ap) < 1,
      { finish, p }
    );
  },
};
