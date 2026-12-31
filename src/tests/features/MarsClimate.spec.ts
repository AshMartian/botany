import { expect, it } from 'vitest';
import { computed, ref } from 'vue';
import {
  sampleMars,
  climateAt,
  SOL_SECONDS,
  solarYield,
  turbineFactor,
  windChannel,
  bindClimate,
  sunAtGlobe,
} from '@/models/MarsClimate';
import { PLANET_WIDTH as w, PLANET_HEIGHT as h } from '@/models/terrain/PlanetTopology';

const landing = { x: w / 4, z: h / 2 };
it('matches globe noon and midnight, dawn in the east and dusk in the west', () => {
  for (const seconds of [0, 120, 840, 1440, SOL_SECONDS * 167, SOL_SECONDS * 502]) {
    const sun = sunAtGlobe(seconds, landing.x);
    const noon = { x: (sun.longitude * w) / 360, z: h * (0.5 - sun.latitude / 180) };
    const local = (x: number, z = noon.z) => sampleMars({ x, z }, seconds, landing.x);
    expect(local(noon.x).up).toBeCloseTo(1, 9);
    expect(local(noon.x + w / 2, h - noon.z).up).toBeCloseTo(-1, 9);
    expect(local(noon.x - w / 4, h / 2).east).toBeGreaterThan(0.9);
    expect(local(noon.x + w / 4, h / 2).east).toBeLessThan(-0.9);
    expect(local(noon.x + w / 4, h / 2).solarFactor).toBeCloseTo(0);
    expect(local(noon.x, h / 6).north).toBeLessThan(0);
    expect(local(noon.x, (5 * h) / 6).north).toBeGreaterThan(0);
  }
  const north = sampleMars({ x: 0, z: 0 }, 167 * SOL_SECONDS, 0);
  const south = sampleMars({ x: 0, z: h }, 167 * SOL_SECONDS, 0);
  expect(north.secondsToSunset).toBe(Infinity);
  expect(north.nightSeconds).toBe(0);
  expect(south.secondsToSunrise).toBe(Infinity);
  expect(south.solarFactor).toBe(0);
});
it('starts at 10, tracks saved time and stays synchronized across atlas travel and scene replacement', () => {
  const clock = ref(0);
  const source = {
    clock: () => clock.value,
    observer: () => landing,
    landing: () => landing,
    channel: () => 0,
    dustFactor: () => 1,
  };
  const stop = bindClimate(source);
  const reading = computed(() => climateAt());
  try {
    expect(reading.value.localHour).toBeCloseTo(10);
    expect(reading.value.secondsToSunset).toBeCloseTo(480);
    expect(reading.value.nightSeconds).toBeCloseTo(720);
    clock.value = 840;
    expect(reading.value.solarFactor).toBe(0);
    expect(reading.value.secondsToSunrise).toBeCloseTo(360);
    const close = bindClimate({ ...source, observer: () => ({ ...landing, x: (3 * w) / 4 }) });
    stop();
    try {
      expect(reading.value.localHour).toBeCloseTo(12);
    } finally {
      close();
    }
  } finally {
    stop();
  }
});
it('uses opposing slopes, rejects hills and pits, and keeps channels productive during lulls', () => {
  expect(windChannel((x) => Math.abs(x) * 0.2)).toBe(1);
  expect(windChannel((x) => x)).toBe(0);
  expect(windChannel((x, z) => Math.hypot(x, z))).toBeCloseTo(0);
  expect(windChannel(() => undefined)).toBeUndefined();
  expect(sampleMars(landing, 0, landing.x, 0.35).valleyWind).toBe(true);
  expect(sampleMars(landing, 0, landing.x, 0).valleyWind).toBe(false);
  expect(turbineFactor(2.9)).toBe(0);
  expect(turbineFactor(15)).toBe(1);
  expect(solarYield(1, 1)).toBeLessThan(0.11);
  for (let t = 0; t < SOL_SECONDS; t += 10) {
    const pass = sampleMars(landing, t, 0, 1);
    expect(pass.windFactor).toBeGreaterThan(0.5);
    expect(sampleMars({ ...landing, x: 0 }, t, 0)).toEqual(sampleMars({ ...landing, x: w }, t, 0));
  }
});
it('keeps a first-sol wind route viable at diverse landing sites without suppressing storms or calms', () => {
  let calm = false,
    storm = false;
  for (let x = 0; x < w; x += w / 24)
    for (let z = 0; z <= h; z += h / 12) {
      let kw = 0;
      for (let t = 0; t < SOL_SECONDS; t += 20) {
        const r = sampleMars({ x, z }, t, x);
        kw += 18 * r.windFactor;
        calm ||= r.windFactor === 0;
        storm ||= r.dust > 0.95;
      }
      expect((kw * 20) / SOL_SECONDS).toBeGreaterThan(6);
    }
  expect(calm && storm).toBe(true);
});
