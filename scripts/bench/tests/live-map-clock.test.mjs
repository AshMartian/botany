import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {
  LIVE_MAP_CLOCK_READINESS,
  assessLiveMapClock,
  ensureLiveMapFrameClock,
  assertLiveMapForegroundCapture,
} from '../../profile-live-map.mjs';
import { LIVE_MAP_PROTOCOL } from '../live-map-report.mjs';

const visible = () => ({ hidden: false, visibilityState: 'visible', focused: true });
const healthy = () => ({
  before: visible(),
  after: visible(),
  foregroundLost: false,
  transitions: [],
  intervals: Array(70).fill(1000 / 60),
  elapsedMs: 1200,
  hostElapsedMs: 1205,
});

test('clock qualification keeps the fixed measurement protocol and accepts a healthy foreground clock', () => {
  assert.equal(LIVE_MAP_CLOCK_READINESS.maxGapMs, LIVE_MAP_PROTOCOL.maxFrameGapMs);
  assert.equal(LIVE_MAP_PROTOCOL.id, 'live-map-fixed-input-v2');
  assert.match(LIVE_MAP_PROTOCOL.initialWaterMode, /dry/);
  assert.deepEqual(assessLiveMapClock(healthy()), { valid: true, findings: [] });
});

test('visible and focused is insufficient when compositor RAF runs at 1 Hz or never arrives', () => {
  for (const intervals of [[1000], [], Array(12).fill(1000)]) {
    const evidence = { ...healthy(), intervals };
    assert.equal(assessLiveMapClock(evidence).valid, false);
  }
});

test('rejects hidden, unfocused, transient foreground loss, malformed and over-deadline observations', () => {
  const invalid = [
    { before: { ...visible(), hidden: true } },
    { after: { ...visible(), focused: false } },
    { transitions: [{ ...visible(), visibilityState: 'hidden' }] },
    { foregroundLost: true },
    { intervals: Array(20).fill(NaN) },
    { intervals: [...Array(69).fill(16), 251] },
    { elapsedMs: 10 },
    { hostElapsedMs: 5001 },
  ];
  for (const changes of invalid)
    assert.equal(assessLiveMapClock({ ...healthy(), ...changes }).valid, false);
  assert.equal(assessLiveMapClock(undefined).valid, false);
});

// Execute the actual page callback with a deterministic compositor clock, no browser/GPU.
function pageWithClock(frameMs, loseForeground = false) {
  const calls = [];
  const listeners = new Map();
  const raf = new Map();
  let now = 0,
    nextId = 0,
    timer;
  const state = visible();
  const eventTarget = (prefix) => ({
    addEventListener: (event, callback) => listeners.set(prefix + event, callback),
    removeEventListener: (event, callback) => {
      assert.equal(listeners.get(prefix + event), callback);
      listeners.delete(prefix + event);
    },
  });
  const page = {
    bringToFront: async () => {
      calls.push('front');
    },
    evaluate: async (callback, options) => {
      calls.push('evaluate');
      const promise = vm.runInNewContext(`(${callback.toString()})(options)`, {
        options,
        performance: { now: () => now },
        document: {
          ...eventTarget('document:'),
          get hidden() {
            return state.hidden;
          },
          get visibilityState() {
            return state.visibilityState;
          },
          hasFocus: () => state.focused,
        },
        window: eventTarget('window:'),
        requestAnimationFrame: (callback) => {
          const id = ++nextId;
          raf.set(id, callback);
          return id;
        },
        cancelAnimationFrame: (id) => raf.delete(id),
        setTimeout: (callback, due) => {
          timer = { callback, due };
        },
      });
      for (now = frameMs; now < timer.due; now += frameMs) {
        const callbacks = [...raf.values()];
        raf.clear();
        callbacks.forEach((callback) => callback(now));
        if (loseForeground && now > 500 && now < 600) {
          // More events than the bounded raw evidence array can retain.
          for (let index = 0; index < 40; index++) listeners.get('window:focus')();
          state.focused = false;
          listeners.get('window:blur')();
          state.focused = true;
          listeners.get('window:focus')();
        }
      }
      now = timer.due;
      timer.callback();
      const result = await promise;
      assert.equal(raf.size, 0);
      assert.equal(listeners.size, 0);
      return JSON.parse(JSON.stringify(result));
    },
  };
  return { page, calls };
}

test('brings the page forward before probing and records bounded raw RAF evidence, cleaning all listeners', async () => {
  const { page, calls } = pageWithClock(1000 / 60);
  const evidence = await ensureLiveMapFrameClock(page);
  assert.deepEqual(calls, ['front', 'evaluate']);
  assert.equal(evidence.valid, true);
  assert(evidence.intervals.length >= 60);
  assert(evidence.intervals.length <= 512);
  assert.equal(evidence.elapsedMs, 1200);
  assert.equal(evidence.limits.timeoutMs, 5000);
});

test('actual probe rejects a visible/focused but screen-blanked 1 Hz clock with retained evidence', async () => {
  const { page } = pageWithClock(1000);
  await assert.rejects(ensureLiveMapFrameClock(page), (error) => {
    assert.equal(error.diagnostics.valid, false);
    assert.equal(error.diagnostics.before.focused, true);
    assert.equal(error.diagnostics.before.hidden, false);
    assert.equal(error.diagnostics.intervals.length, 0);
    return /Unusable foreground frame clock/.test(error.message);
  });
});

test('transient focus loss stays rejected even when the event evidence limit is reached', async () => {
  const { page } = pageWithClock(1000 / 60, true);
  await assert.rejects(ensureLiveMapFrameClock(page), (error) => {
    assert.equal(error.diagnostics.transitions.length, 32);
    assert.equal(error.diagnostics.foregroundLost, true);
    assert.equal(error.diagnostics.after.focused, true);
    return true;
  });
});

test('foreground API failure rejects with evidence instead of proceeding to timed phases', async () => {
  let evaluated = false;
  await assert.rejects(
    ensureLiveMapFrameClock({
      bringToFront: async () => {
        throw Error('Browser disconnected');
      },
      evaluate: async () => {
        evaluated = true;
      },
    }),
    (error) => {
      assert.equal(error.diagnostics.valid, false);
      return /Browser disconnected/.test(error.message);
    }
  );
  assert.equal(evaluated, false);
});

test('a completed capture cannot be accepted after losing focus, even if the page recovered', () => {
  assert.doesNotThrow(() =>
    assertLiveMapForegroundCapture({
      foregroundLost: false,
      foreground: [visible(), visible()],
    })
  );
  for (const capture of [
    undefined,
    { foregroundLost: true, foreground: [visible()] },
    { foregroundLost: false, foreground: [] },
    { foregroundLost: false, foreground: [visible(), { ...visible(), focused: false }, visible()] },
  ])
    assert.throws(() => assertLiveMapForegroundCapture(capture), /incomparable/);
});

test('host watchdog bounds a compositor probe that never completes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = ensureLiveMapFrameClock({
    bringToFront: async () => undefined,
    evaluate: async () => new Promise(() => undefined),
  });
  const rejected = assert.rejects(pending, (error) => {
    assert.equal(error.diagnostics.valid, false);
    return /timed out/.test(error.message);
  });
  t.mock.timers.tick(LIVE_MAP_CLOCK_READINESS.timeoutMs);
  await rejected;
});
