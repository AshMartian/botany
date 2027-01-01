import { approach, face, command } from './pioneer-boarding.mjs';
import { read, capture, support, waitShip, button, nearly } from './pioneer-mission.mjs';
import { readAtlasProjection } from '../polar-ore-ui.mjs';

function range(a, b) {
  const dx = Math.abs(a.x - b.x);
  return Math.hypot(Math.min(dx, 18432 - dx), a.z - b.z);
}
export async function embark(qa) {
  const { page } = qa;
  await qa.walk();
  await approach(qa, 'dz', 8.8, 0.35);
  await approach(qa, 'dx', 0, 0.25);
  await face(qa, Math.PI);
  await approach(qa, 'dz', 5, 0.3);
  await page.waitForTimeout(500);
  if (
    !(await page.getByTestId('machine-glance').filter({ hasText: 'Pioneer shuttle' }).isVisible())
  )
    await approach(qa, 'dz', 3.45, 0.3);
  await page
    .getByTestId('machine-glance')
    .filter({ hasText: 'Pioneer shuttle' })
    .waitFor({ timeout: 4000 });
  await qa.checkpoint('aimed');
  await command(qa, 'F');
  await page.locator('.flight-hud').waitFor({ timeout: 15000 });
}
async function select(qa, origin, far) {
  const { page } = qa;
  const canvas = page.locator('.planet-canvas.is-active:visible');
  const r = await canvas.boundingBox();
  if (far) {
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2;
    for (let n = 0; n < 4; n++) {
      await qa.drag(x - 135, y, 270, 0);
      await page.waitForTimeout(1300);
      const { samples } = await readAtlasProjection(page, 'raster');
      const candidate = samples
        .filter((s) => s.frame === 'raster')
        .sort((a, b) => range(origin, b.point) - range(origin, a.point))[0];
      qa.log('distant-choice', { candidate });
      if (candidate && range(origin, candidate.point) > 4050) {
        await canvas.click({ position: { x: candidate.x * r.width, y: candidate.y * r.height } });
        break;
      }
    }
  } else {
    // The same header action was Return to player before piloting gained Locate shuttle.
    await page.getByTestId('atlas-return-player').click();
    await page.waitForTimeout(500);
    await canvas.click({
      position: { x: r.width / 2 + Math.min(r.width, r.height) * 0.26, y: r.height / 2 },
    });
  }
  await page.waitForTimeout(500);
  await button(page, /^Set (?:waypoint|& redirect)$/).click();
  await page.waitForTimeout(450);
  const risk = page.getByRole('checkbox', { name: /Accept future|Proceed with unverified/ });
  if (await risk.isVisible()) await risk.check();
  const state = await read(page);
  const distance = range(origin, state.waypoint);
  const price = 0.025 + distance / 50000;
  const ui = await page.locator('.prototype-section').innerText();
  const disabled = await page.locator('.transfer-action').isDisabled();
  const detail = {
    distance,
    price,
    ui,
    disabled,
    point: state.waypoint,
    origin,
    available: state.fuel,
  };
  qa.log('flight-quote', detail);
  await qa.checkpoint(far ? 'long-quote' : 'fixed-quote');
  qa.check(
    'quote-' + (far ? 'distant' : 'fixed'),
    (far ? distance > 3750 : Math.abs(distance - 1656) < 30) &&
      disabled === price > state.fuel &&
      ui.includes('Need ' + Number((price * 100).toFixed(1)) + '%'),
    detail
  );
  return detail;
}

export default function scenario({ fuel = '30' } = {}) {
  const startingFuel = Number(fuel) / 100;
  let end;
  return {
    mode: 'fixture',
    startingFuel,
    location: { latitude: 16.875, longitude: -106.875 },
    timeout: 240000,
    hypothesis:
      'On the original chart, a distant quote above 3.75 km blocks 10% without spending. All four fills can fly a fixed 1.656 km atlas route for 2.5 percentage points plus 2 per km. Reload retains arrival and debit.',
    async run(qa) {
      const { page, check } = qa;
      qa.note(
        'Location and starting tank fraction only. No resources or structures. Quoted transfer distance is not manual propulsion range.'
      );
      const start = await capture(qa, 'start');
      support(qa, start, 'supported');
      check('starting-fuel', start.fuel === startingFuel, start.fuel);
      if (startingFuel === 0.3)
        for (const view of ['overview', 'orbit', 'ground']) {
          await qa.view(view);
          await qa.checkpoint(view);
        }
      await embark(qa);
      await page.keyboard.press('KeyT');
      await page.waitForTimeout(400);
      const denied = await capture(qa, 'no-waypoint');
      check('no-charge', /waypoint/i.test(denied.error) && denied.fuel === startingFuel, denied);
      await button(page, 'Atlas').click();
      await page.locator('.planet-canvas.is-active:visible').waitFor();
      await page.waitForTimeout(2200);
      await select(qa, start.anchor, true);
      const fixed = await select(qa, start.anchor, false);
      const t0 = Date.now();
      await page.locator('.transfer-action').click({ timeout: 4500 });
      await waitShip(qa, (s) => s.busy, 8000);
      await qa.checkpoint('departure');
      const phases = [];
      const state = await waitShip(
        qa,
        (s) => {
          if (phases.at(-1)?.phase !== s.title)
            phases.push({ phase: s.title, time: Date.now() - t0, fuel: s.fuel });
          return !s.busy;
        },
        100000
      );
      end = await capture(qa, 'arrival');
      const result = {
        phases,
        elapsedMs: Date.now() - t0,
        requested: fixed.distance,
        delivered: range(start.anchor, end.anchor),
        miss: range(fixed.point, end.anchor),
        paid: start.fuel - end.fuel,
        remaining: state.fuel,
        error: end.error,
      };
      qa.log('flight-result', result);
      check(
        'transfer',
        end.landed &&
          !end.piloting &&
          end.robotVisible &&
          result.miss <= 45 &&
          nearly(result.paid, fixed.price),
        result
      );
      support(qa, end, 'landing-support');
    },
    async afterReload(qa) {
      const s = await capture(qa, 'reloaded');
      qa.check(
        'arrival-persisted',
        s.landed &&
          s.robotVisible &&
          range(end.anchor, s.anchor) < 0.01 &&
          nearly(end.fuel, s.fuel),
        s
      );
    },
  };
}
