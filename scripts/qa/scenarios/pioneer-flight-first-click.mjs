import { byName, sample, until } from './pioneer-flight-orbit.mjs';

export async function pilotCommand(qa, command, target, checkpoint) {
  const { page, activate } = qa;
  let held = false;
  if (checkpoint) {
    await page.exposeFunction('releasePilotMouse', async () => {
      if (!held) return;
      held = false;
      await page.mouse.up();
    });
  }
  const read = await page.evaluateHandle(async (command) => {
    const { getPersonalStarship } = await import('/src/services/PersonalStarship.ts');
    const ship = getPersonalStarship(window.scene),
      state = window.__colonyStores().get('personal-starship');
    const entries = [];
    const add = (kind, extra = {}) =>
      entries.push({
        kind,
        time: performance.now(),
        current: ship.current(),
        sameOwner: ship === getPersonalStarship(window.scene),
        busy: state.busy,
        landed: state.landed,
        piloting: state.piloting,
        flight: !!state.flight,
        error: state.error,
        mode: state.mode,
        phase: state.landingPhase,
        seconds: state.flightElapsedSeconds,
        altitude: state.altitude,
        focus: document.hasFocus(),
        locked: !!document.pointerLockElement,
        ...extra,
      });
    const original = ship[command];
    function observe(...args) {
      add('entry', { args, fuel: state.fuel, wall: Date.now() });
      const result = original.apply(this, args);
      result.then(
        (accepted) => add('result', { accepted }),
        (error) => add('rejected', { message: String(error) })
      );
      return result;
    }
    ship[command] = observe;
    const capture = (e) =>
      add(e.type, {
        trusted: e.isTrusted,
        target: e.target.tagName,
        label: e.target.closest('button')?.textContent?.trim(),
        disabled: e.target.closest('button')?.disabled,
        x: e.clientX,
        y: e.clientY,
      });
    const types = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
    types.forEach((t) => window.addEventListener(t, capture, true));
    let busy = state.busy;
    const stop = state.$subscribe(
      () => {
        if (busy === state.busy) return;
        busy = state.busy;
        add('busy-transition');
        if (busy) void window.releasePilotMouse?.();
      },
      { flush: 'sync' }
    );
    add('attached');
    return (finish) => {
      if (!finish) return entries.some((e) => e.kind === 'result' || e.kind === 'rejected');
      stop();
      if (ship[command] === observe) ship[command] = original;
      types.forEach((t) => window.removeEventListener(t, capture, true));
      return entries;
    };
  }, command);
  let events;
  try {
    if (checkpoint) {
      qa.note(
        'Normal mouse press. Target release at the beginning of the next naturally occurring busy interval. No write or clock intervention.'
      );
      await target.hover();
      await page.mouse.down();
      held = true;
      try {
        await page.waitForFunction(() => !document.querySelector('button:active'), undefined, {
          polling: 'raf',
          timeout: 30000,
        });
      } finally {
        if (held) {
          held = false;
          await page.mouse.up();
        }
      }
    } else await activate(target);
    for (let i = 0; i < 32; i++) {
      await page.waitForTimeout(160);
      if (await read.evaluate((fn) => fn(false))) break;
    }
  } finally {
    events = await read.evaluate((fn) => fn(true));
    await read.dispose();
    qa.log('pilot-command-diagnostic', { command, events });
  }
  return events;
}

export default function scenario({ variant } = {}) {
  return {
    mode: 'fixture',
    hypothesis:
      'On first click below 4 km a retained manually coasting ship must enter Autoland once or give an explicit refusal.',
    async run(qa) {
      const { page, check } = qa;
      qa.note(
        'The return-02 export was captured at the first 4 km attempt. Its durable snapshot is from 4099.875 m, before that attempt. Observe trusted clicks and the unmodified native result, without any other inputs.'
      );
      const start = await sample(qa, 'resumed');
      check(
        'retained-manual',
        qa.resumed &&
          start.mode === 'manual' &&
          start.piloting &&
          !start.landed &&
          start.f.throttle === 0 &&
          Math.abs(start.fuel - 0.388188687) < 1e-6,
        start
      );
      await until(qa, 'below-4000', (s) => s.altitude < 4000, 30000, 100);
      const events = await pilotCommand(
        qa,
        'land',
        byName(page, 'Autoland'),
        variant === 'checkpoint'
      );
      const p = await sample(qa, 'after-first-click');
      const hits = events.filter((e) => e.kind === 'click' && e.trusted && e.label === 'Autoland'),
        calls = events.filter((e) => e.kind === 'entry'),
        results = events.filter((e) => e.kind === 'result');
      check(
        'one-native-click',
        hits.length === 1 && calls.length === 1 && results.length === 1,
        events
      );
      check(
        'acted-or-explained',
        results[0].accepted
          ? p.mode === 'autopilot' && p.landingPhase === 'braking'
          : p.error && p.error !== start.error,
        { events, p }
      );
    },
    async afterReload(qa) {
      const p = await sample(qa, 'coasting-again');
      qa.check(
        'manual-recovery',
        p.piloting && p.mode === 'manual' && p.f.throttle === 0 && p.fuel <= 0.388189,
        p
      );
    },
  };
}
