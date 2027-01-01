import {
  observe,
  sample,
  until,
  plan,
  choose,
  close,
  byName,
  action,
} from './pioneer-flight-orbit.mjs';

export default function scenario({ variant } = {}) {
  let end, controlled;
  const atmosphere = variant === 'atmosphere';
  return {
    mode: 'fixture',
    surfaceHandover: true,
    timeout: 1100000,
    hypothesis: atmosphere
      ? 'Retained atmospheric approach resumes coasting, Autoland brakes on loaded terrain and the landing persists after exit and reload.'
      : 'Continue a retained unpowered orbit. A budgeted deorbit lowers periapsis below 1.8 km. Autoland should brake and park on loaded terrain, allow exit and retain the physical anchor and tank.',
    async run(qa) {
      const { page, check } = qa;
      qa.note(
        'Exact orbit fixture continuation. No further setup, location or fuel. Native terrain loads must come from piloted deorbit or Autoland and match the live subpoint.'
      );
      let start, coast;
      if (atmosphere) {
        start = coast = await sample(qa, 'retained-entry');
        check(
          'continued-entry',
          qa.resumed &&
            start.piloting &&
            !start.landed &&
            start.mode === 'manual' &&
            start.f.throttle === 0 &&
            Math.abs(start.pe - 1800) < 10 &&
            Math.abs(start.fuel - 0.388188687) < 0.00001,
          start
        );
      } else {
        const resume = await sample(qa, 'resumed-orbit');
        check(
          'continued-orbit',
          qa.resumed &&
            resume.piloting &&
            !resume.landed &&
            resume.pe > resume.env.planet.atmosphere.top &&
            resume.mode === 'manual' &&
            resume.f.throttle === 0,
          resume
        );
        await plan(qa, 'retained-plan');
        // The polar orbit is almost edge-on from the initial view.
        const canvas = page.locator('.planet-canvas.is-active:visible');
        const box = await canvas.boundingBox();
        const x = box.x + box.width / 2,
          y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.wheel(0, 500);
        for (let n = 1; n <= 3; n++) {
          await qa.drag(x - 130, y, 260, 0);
          await page.waitForTimeout(900);
          await sample(qa, 'side-orbit-' + n);
        }
        await choose(qa, /Deorbit/);
        await qa.activate(page.locator('.flight-plan summary'));
        await page.waitForTimeout(1200);
        const quote = await sample(qa, 'return-estimate');
        const text = await page.locator('.flight-plan').innerText();
        await qa.activate(page.locator('.flight-plan summary'));
        check('deorbit-budget', !(await action(qa).isDisabled()), { text, quote });
        start = await observe(page);
        await qa.activate(action(qa));
        const active = await until(
          qa,
          'engage',
          (p) => p.mode === 'autopilot' || p.fuel < start.fuel,
          8000,
          80
        );
        await sample(qa, 'retrograde');
        if (await page.locator('.flight-plan').isVisible()) await close(qa);
        coast = await until(qa, 'burn', (p) => p.mode === 'manual', 80000, 180);
        const { ispSeconds, dryMass, fuelMass } = coast.env.vehicle;
        const deltaV =
          ispSeconds *
          9.80665 *
          Math.log((dryMass + fuelMass * start.fuel) / (dryMass + fuelMass * coast.fuel));
        qa.log('burn-result', { text, start, active, coast, deltaV });
        await sample(qa, 'post-burn');
        check(
          'lowered-periapsis',
          coast.fuel < start.fuel && coast.pe < 1800 && coast.f.throttle === 0,
          { start, coast, deltaV }
        );
        await plan(qa, 'entry-prediction');
        await close(qa);
        await until(
          qa,
          'coast-to-air',
          (s) => s.altitude < s.env.planet.atmosphere.top,
          390000,
          1000
        );
        await sample(qa, 'atmosphere');
      }
      const attempts = [];
      const thresholds = [4000, 2200, 1200, 700, 450, 300, 180, 90];
      for (const threshold of thresholds) {
        const before = await until(
          qa,
          'below-' + threshold,
          (s) => s.altitude < threshold || s.landed,
          430000,
          threshold > 1000 ? 700 : 120
        );
        if (before.landed) break;
        await qa.activate(byName(page, 'Autoland'));
        await page.waitForTimeout(300);
        const after = await until(qa, 'landing-response', (s) => !s.busy, 30000, 110);
        attempts.push({ threshold, before, after });
        await sample(qa, 'autoland-' + threshold);
        if (after.mode === 'autopilot' || after.landed) break;
      }
      qa.log('autoland-attempts', { attempts });
      const braking = await until(
        qa,
        'braking',
        (s) => s.landingPhase === 'descent' || s.mode === 'manual' || s.landed,
        85000,
        150
      );
      await sample(qa, 'braked');
      qa.log('braking-result', { braking });
      await until(qa, 'approach', (s) => s.landed || s.altitude < 80, 180000, 110);
      await sample(qa, 'final-approach');
      let last;
      const touch = await until(
        qa,
        'contact',
        (s) => {
          if (!s.landed) last = s;
          return s.landed;
        },
        55000,
        45
      );
      controlled = {
        last,
        contactSpeed: touch.contactSpeed,
        landingOutcome: touch.landingOutcome,
        engaged: attempts.some((a) => a.after.mode === 'autopilot'),
        handovers: await page.evaluate(() => window.__lateAudit.trustedAtlasTransfers),
      };
      await page.waitForTimeout(1200);
      await sample(qa, 'parked');
      await qa.activate(byName(page, 'Exit ship'));
      await until(qa, 'exit', (s) => !s.piloting && !s.disembarking, 22000);
      end = await sample(qa, 'disembarked');
      qa.log('return-result', { start, coast, touch, end, attempts });
    },
    async afterReload(qa) {
      const p = await sample(qa, 'return-reload');
      qa.check(
        'restored',
        !p.piloting &&
          p.landed &&
          Math.abs(p.fuel - end.fuel) < 0.00001 &&
          Math.hypot(p.anchor.x - end.anchor.x, p.anchor.z - end.anchor.z) < 0.01,
        { end, p }
      );
      qa.check(
        'native-handover',
        controlled.handovers.some(
          (h) => h.source === 'native-surface-handover' && h.outcome === 'succeeded'
        ),
        controlled
      );
      qa.check(
        'guided-contact',
        controlled.engaged &&
          controlled.landingOutcome === 'controlled' &&
          Number.isFinite(controlled.contactSpeed) &&
          controlled.contactSpeed <= 3,
        controlled
      );
      qa.check('landed-with-propellant', end.fuel > 0 && end.landed, end);
    },
  };
}
