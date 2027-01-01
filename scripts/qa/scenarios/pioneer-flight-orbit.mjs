import { embark } from './pioneer-flight-range.mjs';

async function observe(page) {
  const p = await page.evaluate(() => {
    const s = window.__colonyStores().get('personal-starship');
    const canvas = document.querySelector('.orbital-map canvas.planet-canvas');
    const scene =
      canvas &&
      window.scene
        .getEngine()
        .constructor.Instances.find((e) => e.getRenderingCanvas() === canvas)
        ?.scenes.find((sc) => !sc.isDisposed && sc.getMeshByName('atlasMars'));
    const overlays = scene?.meshes
      .filter(
        (m) =>
          m.isEnabled() &&
          /^pioneer-(flight-(ship|apoapsis|periapsis|impact)|coast-trajectory|planned-trajectory)$/.test(
            m.name
          )
      )
      .map((m) => [m.name, m.getTotalVertices()]);
    const {
      flight: f,
      flightEnvironment: env,
      anchor,
      flightElapsedSeconds: seconds,
      landed,
      piloting,
      maneuver,
      mode,
      fuel,
      status,
      error,
      altitude,
      airborne,
    } = s;
    return JSON.parse(
      JSON.stringify({
        f,
        env,
        anchor,
        seconds,
        landed,
        piloting,
        maneuver,
        mode,
        fuel,
        status,
        error,
        altitude,
        airborne,
        overlays,
        busy: s.busy,
        landingPhase: s.landingPhase,
        contactSpeed: s.contactSpeed,
        landingOutcome: s.landingOutcome,
        disembarking: s.disembarking,
        landingTarget: s.landingTarget,
        location: s.flightGeographicAnchor,
        headingLabel: document.querySelector('.attitude svg')?.getAttribute('aria-label'),
        wall: Date.now(),
      })
    );
  });
  if (!p.env || !p.f) return p;
  // Independent osculating elements using energy and angular momentum.
  const a = p.env.anchor ?? { x: 0, y: 0, z: 0 },
    R = p.env.planet.radius,
    mu = p.env.planet.surfaceGravity * R * R;
  const x = p.f.position.x - a.x,
    y = p.f.position.y - a.y + R,
    z = p.f.position.z - a.z;
  const v = p.f.velocity,
    r = Math.hypot(x, y, z),
    speed = Math.hypot(v.x, v.y, v.z);
  const h = Math.hypot(y * v.z - z * v.y, z * v.x - x * v.z, x * v.y - y * v.x);
  const energy = speed ** 2 / 2 - mu / r,
    ecc = Math.sqrt(Math.max(0, 1 + (2 * energy * h * h) / (mu * mu)));
  const ap = energy >= 0 ? null : (-mu * (1 + ecc)) / (2 * energy) - R,
    pe = (h * h) / (mu * (1 + ecc)) - R;
  const groundRange = R * Math.atan2(Math.hypot(x, z), y);
  // Differentiate latitude and longitude one metre along the nose to check the local compass.
  const lat = Math.PI / 2 - (p.location.z * Math.PI) / p.env.planet.addressHeight;
  const geo = (X, Y, Z) => [
    Math.asin((Math.sin(lat) * Y - Math.cos(lat) * Z) / Math.hypot(X, Y, Z)),
    Math.atan2(X, Math.cos(lat) * Y + Math.sin(lat) * Z),
  ];
  const [latitude, longitude] = geo(x, y, z),
    { yaw, pitch } = p.f;
  const [nextLat, nextLon] = geo(
    x + Math.sin(yaw) * Math.sin(pitch),
    y + Math.cos(pitch),
    z + Math.cos(yaw) * Math.sin(pitch)
  );
  const east = Math.sin(nextLon - longitude) * Math.cos(latitude);
  const heading = ((Math.atan2(east, nextLat - latitude) * 180) / Math.PI + 360) % 360;
  const displayed = Number(p.headingLabel?.match(/Heading (\d+)/)?.[1]);
  return {
    ...p,
    speed,
    groundRange,
    heading,
    displayed,
    ap,
    pe,
    energy,
    ecc,
    radial: (x * v.x + y * v.y + z * v.z) / r,
  };
}
async function sample(qa, name) {
  const p = await observe(qa.page);
  const display = await qa.page.locator('.flight-hud:visible,.flight-plan:visible').allInnerTexts();
  qa.log('pilot-state', { name, p, display });
  await qa.checkpoint(name);
  return p;
}
async function until(qa, name, stop, ms, step = 280) {
  const deadline = Date.now() + ms,
    track = [];
  try {
    while (Date.now() < deadline) {
      const p = await observe(qa.page);
      const errors = await qa.page.evaluate(() => window.__lateForbiddenCalls?.length);
      if (errors) throw Error('Forbidden runtime call. See page errors and native call stack.');
      const { env, ...rest } = p;
      track.push(rest);
      if (stop(p)) return p;
      await qa.page.waitForTimeout(step);
    }
    throw Error(name + ' exceeded ' + ms + ' ms. Last sample ' + JSON.stringify(track.at(-1)));
  } finally {
    qa.log('flight-track', { name, track });
  }
}
const byName = (page, name) => page.getByRole('button', { name, exact: true });
async function plan(qa, name) {
  const { page } = qa;
  if (!(await page.locator('.flight-plan').isVisible())) {
    if (qa.touch) await qa.activate(byName(page, 'Atlas'));
    else await page.keyboard.press('KeyM');
  }
  const plan = page.locator('.flight-plan');
  await plan.waitFor({ timeout: 10000 });
  await page.waitForTimeout(1800);
  const text = await plan.innerText();
  qa.check(
    name + '-forecast',
    ['Apoapsis', 'Periapsis', 'Burn estimate', 'Landing reserve'].every((t) => text.includes(t)) &&
      !/NaN|Infinity/.test(text),
    text
  );
  return sample(qa, name);
}
async function close(qa) {
  await qa.activate(byName(qa.page, 'Close atlas'));
  await qa.page.locator('.flight-plan').waitFor({ state: 'hidden' });
}
async function choose(qa, name) {
  await qa.activate(qa.page.locator('.flight-plan [role=combobox]'));
  await qa.activate(qa.page.getByRole('option', { name }));
}
const action = (qa) => qa.page.locator('.flight-plan .plan-action');
async function attitude(qa, tilted) {
  const { page, check } = qa;
  qa.log('manual-start', { p: await observe(page) });
  await page.keyboard.press('KeyZ');
  const first = await until(qa, 'fuel-out', (s) => s.fuel < 1e-8 && !s.landed, 25000, 110);
  await sample(qa, 'ballistic');
  if (tilted) {
    await page.keyboard.down('KeyW');
    try {
      await until(qa, 'tilt', (s) => Math.abs(s.f.pitch) > 0.82, 4500, 40);
    } finally {
      await page.keyboard.up('KeyW');
    }
  }
  const coast = await plan(qa, 'air-coast');
  check(
    'unpowered',
    coast.fuel < 1e-8 &&
      coast.altitude > first.altitude &&
      (tilted ? Math.abs(coast.f.pitch) > 0.8 : Math.abs(coast.f.pitch) < 0.005),
    coast
  );
  await close(qa);
  const peak = await until(qa, 'apex', (s) => s.radial <= 0, 130000);
  await sample(qa, 'apex');
  const descent = await until(qa, 'descent', (s) => s.altitude < 1200 && s.radial < 0, 150000);
  await sample(qa, 'entry');
  const contact = await until(qa, 'contact', (s) => s.landed, 75000, 100);
  await page.waitForTimeout(1500);
  const end = await sample(qa, 'ground');
  qa.log('air-result', { tilted, first, coast, peak, descent, contact, end });
  check(
    'energy-lost',
    peak.energy < first.energy - 1 && descent.energy < peak.energy && end.landed && end.fuel < 1e-8,
    { first, peak, descent, end }
  );
  return end;
}

async function shortHop(qa) {
  const { page, check, activate } = qa;
  qa.log('manual-start', { p: await observe(page) });
  await activate(byName(page, 'Full'));
  const powered = await until(qa, 'manual-launch', (s) => !s.landed && s.altitude > 5, 12500, 75);
  await activate(byName(page, 'Cut'));
  const cut = await sample(qa, 'pilot-cut');
  check('manual-power', powered.fuel < 0.3 && cut.f.throttle === 0, cut);
  await activate(byName(page, 'Autoland'));
  const active = await until(qa, 'guided-landing', (s) => s.mode === 'autopilot' || s.error, 5000);
  check('autoland', active.mode === 'autopilot', active);
  await activate(byName(page, 'Autopilot on'));
  const manual = await sample(qa, 'takeover');
  check('takeover', manual.mode === 'manual' && !manual.landed, manual);
  await activate(byName(page, 'Cut'));
  await activate(byName(page, 'Autoland'));
  await sample(qa, 'guidance');
  const contact = await until(qa, 'ground-contact', (s) => s.landed, 125000);
  await page.waitForTimeout(1200);
  const end = await sample(qa, 'landed');
  check(
    'landing-reserve',
    end.landed && end.mode === 'manual' && end.fuel >= 0.1 && end.fuel < cut.fuel,
    { contact, end }
  );
  return end;
}
async function orbital(qa, limited) {
  const { page, check } = qa;
  qa.log('automatic-start', { p: await observe(page) });
  await qa.activate(action(qa));
  const active = await until(qa, 'ignition', (s) => s.mode === 'autopilot' || s.error, 5000);
  check('engaged-launch', active.maneuver === 'launch', active);
  await qa.page.waitForTimeout(1900);
  await sample(qa, 'powered-forecast');
  if (await page.locator('.flight-plan').isVisible()) await close(qa);
  const soaring = await until(qa, 'ascent', (s) => s.altitude > 1200 || s.mode === 'manual', 90000);
  await sample(qa, 'ascent');
  const coast = await until(qa, 'insertion', (s) => s.mode === 'manual' || s.landed, 360000, 500);
  await sample(qa, 'coasting');
  const chart = await plan(qa, 'orbital-forecast');
  if (limited) {
    check(
      'stopped-before-insertion',
      coast.f.throttle === 0 && coast.fuel >= 0.1 && /reserve/i.test(coast.error) && coast.pe < 0,
      { active, soaring, coast, chart }
    );
    await close(qa);
    await page.waitForTimeout(6500);
    return sample(qa, 'reserve-coast');
  }
  check(
    'stable-insertion',
    coast.pe > coast.env.planet.atmosphere.top &&
      coast.ecc < 0.03 &&
      coast.f.throttle === 0 &&
      coast.fuel >= 0.1,
    { active, soaring, coast, chart }
  );
  const overlays = [
    'pioneer-flight-ship',
    'pioneer-coast-trajectory',
    'pioneer-flight-apoapsis',
    'pioneer-flight-periapsis',
  ];
  check(
    'orbit-markers',
    overlays.every(
      (id) => chart.overlays?.filter(([n, count]) => n === id && count > 1).length === 1
    ),
    chart.overlays
  );
  const values = await page.locator('.flight-values:first-of-type dd').allInnerTexts();
  const metres = (t) => parseFloat(t) * (t.includes('km') ? 1000 : 1);
  check(
    'apsides-match',
    Math.abs(metres(values[0]) - chart.ap) < 15 && Math.abs(metres(values[1]) - chart.pe) < 15,
    { values, chart }
  );
  await page.waitForTimeout(2300);
  const stable = await observe(page);
  check(
    'bounded-orbit-markers',
    stable.overlays.length === chart.overlays.length &&
      stable.overlays.every(([, count]) => count <= 513),
    stable.overlays
  );
  await choose(qa, /Circularize/);
  await sample(qa, 'circularization');
  await choose(qa, /Deorbit/);
  await sample(qa, 'deorbit');
  await close(qa);
  await page.waitForTimeout(6500);
  const end = await sample(qa, 'orbital-coast');
  check('orbital-heading', Math.abs(((end.displayed - end.heading + 540) % 360) - 180) < 2, end);
  check(
    'coasting',
    Math.abs(end.energy - chart.energy) < 1 &&
      end.fuel === chart.fuel &&
      end.seconds > chart.seconds + 2,
    { chart, end }
  );
  return end;
}

export default function scenario({ variant = 'orbital' } = {}) {
  if (variant === 'limited-reload') {
    const restored = async (qa, name) => {
      const p = await sample(qa, name);
      qa.check(
        name + '-ballistic',
        qa.resumed &&
          p.piloting &&
          !p.landed &&
          p.mode === 'manual' &&
          p.f.throttle === 0 &&
          Math.abs(p.fuel - 0.2493) < 0.0001 &&
          Math.abs(p.pe + 20956) < 10 &&
          Math.abs(p.ap - 7196) < 10,
        p
      );
    };
    return {
      mode: 'fixture',
      hypothesis:
        'The exact retained 60% cutoff checkpoint restores manual coasting on the same suborbital trajectory, without adding fuel.',
      run: (qa) => restored(qa, 'continued'),
      afterReload: (qa) => restored(qa, 'restored'),
    };
  }
  if (!['orbital', 'limited', 'touch', 'upright', 'tilted'].includes(variant))
    throw Error('Unknown flight variant');
  const touch = variant === 'touch',
    limited = variant === 'limited',
    orbit = variant === 'orbital' || limited;
  const startingFuel = touch ? 0.3 : limited ? 0.6 : orbit ? 1 : 0.1;
  let end;
  return {
    mode: 'fixture',
    startingFuel,
    touch,
    location: { latitude: 16.875, longitude: -106.875 },
    timeout: 900000,
    hypothesis: limited
      ? 'At 60%, the ideal budget allows launch but an increasing dynamic landing reserve stops the burn short of orbit. Reload restores a manual coast before impact.'
      : orbit
        ? 'At 100%, orbital launch attains a closed orbit above the atmosphere, M shows the correct apsides, coasting conserves energy and reload resumes unpowered flight.'
        : touch
          ? 'At 30%, orbital launch is blocked. Touch throttle, cut and automatic landing deliver a short hop above reserve, retained after reload.'
          : 'At 10%, a full vertical burn followed by ' +
            variant +
            ' empty-tank coast loses energy in air. Touchdown and zero fuel persist.',
    async run(qa) {
      const { page, check } = qa;
      qa.note(
        'Declared fixture grants starting tank and location only. Independent range is great-circle displacement from the launch basis before any terrain rebase. No purchased fuel or economy claim.'
      );
      const start = await sample(qa, 'parked');
      check('starting-fuel', start.fuel === startingFuel, start);
      await embark(qa);
      const ground = await plan(qa, 'preflight');
      const disabled = await action(qa).isDisabled();
      check('launch-budget', disabled === !orbit && ground.fuel === startingFuel, {
        disabled,
        ground,
      });
      if (orbit)
        check(
          'planned-trajectory',
          ground.overlays?.some(([n, count]) => n === 'pioneer-planned-trajectory' && count >= 2),
          ground.overlays
        );
      await qa.activate(page.locator('.flight-plan summary'));
      await page.waitForTimeout(700);
      const text = await page.locator('.flight-plan').innerText();
      check(
        'details',
        ['After burn', 'Full-thrust time', 'Air density', 'Planet radius'].every((label) =>
          text.includes(label)
        ),
        text
      );
      await sample(qa, 'data');
      await qa.activate(page.locator('.flight-plan summary'));
      if (orbit) end = await orbital(qa, limited);
      else {
        await close(qa);
        if (touch) end = await shortHop(qa);
        else end = await attitude(qa, variant === 'tilted');
      }
    },
    async afterReload(qa) {
      const p = await sample(qa, 'restored');
      if (orbit)
        qa.check(
          'orbit-recovered',
          p.piloting &&
            !p.landed &&
            p.mode === 'manual' &&
            p.f.throttle === 0 &&
            p.fuel <= end.fuel + 0.00001 &&
            p.fuel > end.fuel - 0.02 &&
            (limited ? p.pe < 0 : p.pe > p.env.planet.atmosphere.top),
          { p, end }
        );
      else
        qa.check(
          'landing-recovered',
          p.landed &&
            !p.piloting &&
            Math.abs(p.fuel - end.fuel) < 0.00001 &&
            Math.hypot(p.anchor.x - end.anchor.x, p.anchor.z - end.anchor.z) < 0.01,
          { p, end }
        );
    },
  };
}

export { observe, sample, until, plan, choose, close, byName, action };
