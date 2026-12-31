import { shallowRef } from 'vue';
import alea from 'alea';
import { createNoise3D } from 'simplex-noise';
import {
  PLANET_HEIGHT,
  PLANET_WIDTH,
  normalizeGeographic,
  type PlanetPoint,
} from './terrain/PlanetTopology';

// A game minute per local hour. Use the saved simulation tick, never the
// device clock: pausing the game also pauses night and battery discharge.
export const SOL_SECONDS = 1440;
const tau = Math.PI * 2;
const radians = Math.PI / 180;
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const wrap = (n: number, period: number) => ((n % period) + period) % period;
const noise = createNoise3D(alea('mars-weather-2'));
interface ClimateSource {
  clock(): number;
  landing(): PlanetPoint;
  observer(): PlanetPoint;
  site?(id: string): PlanetPoint | undefined;
  dustFactor(p: PlanetPoint): number;
  channel(p: PlanetPoint): number;
}

const active = shallowRef<ClimateSource>();
export function bindClimate(source: ClimateSource) {
  active.value = source;
  return () => {
    if (active.value === source) active.value = undefined;
  };
}
export function climateActive() {
  return !!active.value;
}

/** Start the founding settlement in daylight. Its saved survey origin stays
 * fixed across atlas travel and chart changes. Longitude increases east. */
export function sunAtGlobe(
  seconds = active.value?.clock() ?? 0,
  landingX = active.value?.landing().x ?? 0
) {
  const sols = seconds / SOL_SECONDS;
  // Circular orbit approximation, starting at northern spring equinox.
  const latitude =
    Math.asin(Math.sin(25.19 * radians) * Math.sin((tau * (sols % 668.6)) / 668.6)) / radians;
  const longitude = wrap((360 * landingX) / PLANET_WIDTH + 30 - 360 * (sols % 1), 360);
  return { latitude, longitude };
}

/** Wind is channelled by facing slopes with an open axis between them.
 * A uniform hillside, a ridge and a closed crater do not form a pass. */
export function windChannel(height: (dx: number, dz: number) => number | undefined) {
  const center = height(0, 0);
  if (center === undefined) return;
  let best: number | undefined;
  for (const r of [18, 46]) {
    const h = Array.from({ length: 8 }, (_, i) =>
      height(Math.cos((i * tau) / 8) * r, Math.sin((i * tau) / 8) * r)
    );
    if (h.some((v) => v === undefined)) continue;
    for (let i = 0; i < 4; i++) {
      const walls = Math.min(h[i]!, h[i + 4]!);
      const throat = Math.max(center, h[i + 2]!, h[(i + 6) % 8]!);
      best = Math.max(best ?? 0, clamp((walls - throat) / (r * 0.14)));
    }
  }
  return best;
}

export function turbineFactor(speed: number) {
  // Feather at rated output. Below cut-in the rotor is stationary.
  return clamp((speed ** 3 - 3 ** 3) / (11 ** 3 - 3 ** 3));
}
export function solarYield(up: number, dust: number) {
  return clamp(up) * (1 - 0.9 * clamp(dust));
}

// Residents may request many phase boundaries per frame. Keep solar
// geometry independent of terrain sampling, atmospheric queries and gusts.
function solarGeometry(point: PlanetPoint, seconds: number, landingX: number) {
  const p = normalizeGeographic(point);
  const sun = sunAtGlobe(seconds, landingX);
  const lat = Math.PI * (0.5 - p.z / PLANET_HEIGHT);
  const lon = (tau * p.x) / PLANET_WIDTH;
  const dec = sun.latitude * radians;
  const hour = lon - sun.longitude * radians;
  const cosLat = Math.cos(lat),
    sinLat = Math.sin(lat);
  const meridian = Math.cos(dec) * Math.cos(hour);
  const up = sinLat * Math.sin(dec) + cosLat * meridian;
  const east = -Math.cos(dec) * Math.sin(hour);
  const north = cosLat * Math.sin(dec) - sinLat * meridian;
  const localHour = wrap(12 + (24 * hour) / tau, 24);
  const horizon = -Math.tan(lat) * Math.tan(dec);
  const halfDay = (Math.acos(Math.min(1, Math.max(-1, horizon))) * SOL_SECONDS) / tau;
  const localSeconds = (localHour * SOL_SECONDS) / 24;
  const polar = Math.abs(horizon) >= 1;
  const daylight = up > 1e-9;
  const secondsToSunrise = polar
    ? Infinity
    : wrap(SOL_SECONDS / 2 - halfDay - localSeconds, SOL_SECONDS);
  const secondsToSunset = polar
    ? Infinity
    : wrap(SOL_SECONDS / 2 + halfDay - localSeconds, SOL_SECONDS);
  const nightSeconds = polar && !daylight ? Infinity : SOL_SECONDS - 2 * halfDay;

  return {
    east,
    north,
    up,
    daylight,
    localHour,
    secondsToSunrise,
    secondsToSunset,
    nightSeconds,
    cosLat,
    sinLat,
    lon,
  };
}

export function siteSolar(id: string, seconds: number) {
  const source = active.value;
  if (!source) return;
  const point = source.site?.(id) ?? source.observer();
  return solarGeometry(point, seconds, source.landing().x);
}

export function sampleMars(
  point: PlanetPoint,
  seconds: number,
  landingX: number,
  channel = 0,
  dustFactor = 1
) {
  const {
    east,
    north,
    up,
    daylight,
    localHour,
    secondsToSunrise,
    secondsToSunset,
    nightSeconds,
    cosLat,
    sinLat,
    lon,
  } = solarGeometry(point, seconds, landingX);
  // Advect two spatial scales on a sphere so neither the date line nor
  // midnight causes a jump. Elevation channels shelter a steady wind floor.
  const x = cosLat * Math.cos(lon),
    y = cosLat * Math.sin(lon);
  const front = noise(5 * x + seconds / 340, 5 * y, 5 * sinLat - seconds / 710);
  const local = noise(31 * x + seconds / 79, 31 * y - seconds / 143, 31 * sinLat);
  const dust = clamp((0.25 + 0.67 * front + 0.22 * local) * dustFactor);
  const gust = noise(13 * x, 13 * y + seconds / 103, 13 * sinLat + 11);
  const passage = clamp(channel);
  const windMps = Math.max(
    0,
    8.8 +
      2 * Math.abs(sinLat) +
      2.6 * passage +
      (1 - 0.8 * passage) * (4.5 * gust + 2.4 * local + 2.7 * front)
  );
  return {
    east,
    north,
    up,
    daylight,
    localHour,
    secondsToSunrise,
    secondsToSunset,
    nightSeconds,
    windMps,
    dust,
    channel: passage,
    valleyWind: passage > 0.25,
    solarFactor: solarYield(up, dust),
    windFactor: turbineFactor(windMps),
  };
}

export function climateAt(point?: PlanetPoint, includeWindChannel = true) {
  const source = active.value;
  const p = point ?? source?.observer() ?? { x: 0, z: PLANET_HEIGHT / 2 };
  return sampleMars(
    p,
    source?.clock() ?? 0,
    source?.landing().x ?? 0,
    includeWindChannel ? source?.channel(p) : 0,
    source?.dustFactor(p)
  );
}
