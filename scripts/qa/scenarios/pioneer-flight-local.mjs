import { embark } from './pioneer-flight-range.mjs';
import { capture, waitShip, button, dist, nearly } from './pioneer-mission.mjs';

// Baseline characterisation. Preserve landing and reload evidence even on a shortfall.
export default function scenario({ variant } = {}) {
  const reserve = variant === 'reserve';
  let result;
  return {
    mode: 'fixture',
    startingFuel: 0.012,
    location: { latitude: 16.875, longitude: -106.875 },
    timeout: 180000,
    hypothesis: reserve
      ? 'At 1.2% the same local trip must be refused before takeoff and retain the starting anchor and fuel on reload.'
      : 'At the displayed local 1.2% threshold, thrust-driven autopilot should reach its selected landing marker within 5 m, touch down in 110 s, and persist actual fuel and position.',
    async run(qa) {
      const { page, check } = qa;
      qa.note(
        'Fixture grants the starting tank only. No other propellant, buildings or controls injected.'
      );
      const before = await capture(qa, 'start');
      await embark(qa);
      await button(page, 'Atlas').click();
      const canvas = page.locator('.planet-canvas.is-active:visible');
      await canvas.waitFor();
      await page.waitForTimeout(1800);
      const r = await canvas.boundingBox();
      await canvas.click({
        position: { x: r.width / 2 + Math.min(r.width, r.height) * 0.016, y: r.height / 2 },
      });
      await page.waitForTimeout(500);
      await button(page, 'Set waypoint').click();
      await page.waitForTimeout(400);
      const risk = page.getByRole('checkbox', { name: /Accept future|Proceed with unverified/ });
      if (await risk.isVisible()) await risk.check();
      const displayed = await page.locator('.prototype-section').innerText();
      const prior = await capture(qa, 'local-quote');
      const request = dist(before.anchor, prior.waypoint);
      if (reserve) {
        const action = page.locator('.transfer-action');
        await action.scrollIntoViewIfNeeded();
        await qa.checkpoint('reserve-quote');
        check(
          'reserve-block',
          request > 40 &&
            request < 200 &&
            (await action.isDisabled()) &&
            prior.fuel === 0.012 &&
            displayed.includes('Fuel 1.2%'),
          { request, displayed }
        );
        await button(page, 'Close atlas').click();
        await page.keyboard.press('KeyT');
        await page.waitForTimeout(1600);
        const refused = await capture(qa, 'reserve-guard');
        check(
          'command-refused',
          refused.landed &&
            refused.mode === 'manual' &&
            refused.fuel === 0.012 &&
            /fuel|propellant/i.test(refused.error),
          refused
        );
        result = { landed: before.anchor, remaining: before.fuel };
        return;
      }
      check(
        'local-threshold',
        request > 40 && request < 200 && displayed.includes('Need 1.2%') && prior.fuel === 0.012,
        { displayed, request }
      );
      const start = Date.now();
      await page.locator('.transfer-action').click({ timeout: 4000 });
      const launched = await waitShip(
        qa,
        (s) => s.mode === 'autopilot' && s.landingTarget && !s.landed,
        8000
      );
      await qa.checkpoint('local-flight');
      const samples = [];
      let coast = false;
      const arrived = await waitShip(
        qa,
        (s) => {
          samples.push({
            ms: Date.now() - start,
            fuel: s.fuel,
            h: s.altitude,
            mode: s.mode,
            velocity: s.flight?.velocity,
            position: s.flight?.position,
          });
          if (!coast && s.fuel < 0.00001) coast = true;
          return s.landed;
        },
        110000
      );
      await page.waitForTimeout(700);
      const end = await capture(qa, 'touchdown');
      result = {
        request,
        target: launched.landingTarget,
        start: before.anchor,
        landed: end.anchor,
        miss: dist(launched.landingTarget, end.anchor),
        delivered: dist(before.anchor, end.anchor),
        remaining: end.fuel,
        ms: samples.at(-1).ms,
        coast,
      };
      qa.log('local-result', { result, samples });
      check('touchdown', arrived.landed && end.piloting, end);
    },
    async afterReload(qa) {
      const restored = await capture(qa, 'restored');
      qa.check(
        'persisted',
        dist(result.landed, restored.anchor) < 0.01 && nearly(result.remaining, restored.fuel),
        restored
      );
      if (!reserve) qa.check('reached-marker', result.miss <= 5, result);
    },
  };
}
