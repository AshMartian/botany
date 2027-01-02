/**
 * Patched-conic storyboard for the fictional Pioneer mission. Coplanar, circular
 * planet paths, spherical bodies, impulses at the centres of the rendered burns.
 * SI internally. Do not use the compressed gameplay planet or a save's clock.
 * https://ssd.jpl.nasa.gov/astro_par.html
 * https://ssd.jpl.nasa.gov/planets/approx_pos.html
 * https://ssd.jpl.nasa.gov/planets/phys_par.html
 * https://ssd.jpl.nasa.gov/sats/phys_par/ (Mars alone)
 */
const TAU = 2 * Math.PI;
const AU = 149_597_870_700;
const DAY = 86_400;
const sunMu = 1.3271244004127942e20;
const earthMu = 3.98600435507e14;
const marsMu = 4.282837362e13;
const earthRadiusM = 6_371_008;
const marsRadiusM = 3_389_500;
const earthSpin = TAU / 86_164.09054;
const marsSpin = TAU / (1.02595676 * DAY);
const parkingAltitudeM = 185_000;
const capturePeriapsisM = 300_000;
const captureApoapsisM = 10_000_000;
const deorbitPeriapsisM = -100_000; // Virtual. Stop at atmospheric interface.
const entryAltitudeM = 120_000;

function ellipse(mu: number, periapsis: number, apoapsis: number) {
  const a = (periapsis + apoapsis) / 2;
  const e = (apoapsis - periapsis) / (2 * a);
  const n = Math.sqrt(mu / a ** 3);
  const speed = (r: number) => Math.sqrt(mu * (2 / r - 1 / a));
  return { a, e, n, period: TAU / n, speed };
}

const earth = ellipse(sunMu, AU, AU);
const marsDistanceM = 1.52371034 * AU;
const mars = ellipse(sunMu, marsDistanceM, marsDistanceM);
const transfer = ellipse(sunMu, AU, marsDistanceM);
const transferTimeS = transfer.period / 2;
const marsLeadRad = Math.PI - mars.n * transferTimeS;
const departureExcessMps = transfer.speed(AU) - earth.speed(AU);
const arrivalExcessMps = mars.speed(marsDistanceM) - transfer.speed(marsDistanceM);
const parkingR = earthRadiusM + parkingAltitudeM;
const parking = ellipse(earthMu, parkingR, parkingR);
const captureR = marsRadiusM + capturePeriapsisM;
const apoapsisR = marsRadiusM + captureApoapsisM;
const capture = ellipse(marsMu, captureR, apoapsisR);
const descent = ellipse(marsMu, marsRadiusM + deorbitPeriapsisM, apoapsisR);
const entryR = marsRadiusM + entryAltitudeM;
const entryAnomaly = TAU - Math.acos((1 - entryR / descent.a) / descent.e);
const entrySpeedMps = descent.speed(entryR);
const toEntryTimeS = (entryAnomaly - descent.e * Math.sin(entryAnomaly) - Math.PI) / descent.n;

function hyperbola(mu: number, periapsis: number, excess: number) {
  const a = mu / excess ** 2; // Magnitude of the negative semi-major axis.
  const e = 1 + periapsis / a;
  const n = Math.sqrt(mu / a ** 3);
  const speed = Math.sqrt(excess ** 2 + (2 * mu) / periapsis);
  return { a, e, n, speed, asymptoteRad: Math.acos(-1 / e) };
}

const escape = hyperbola(earthMu, parkingR, departureExcessMps);
const approach = hyperbola(marsMu, captureR, arrivalExcessMps);
// Both relative asymptotic velocity vectors point +Y in this solar chart.
// At arrival Mars is travelling down the page faster than Pioneer.
const escapeOrientation = Math.PI / 2 - escape.asymptoteRad;
const approachOrientation = approach.asymptoteRad - Math.PI / 2;

/** Altitudes above the mean surface, burn magnitudes positive, angles in radians. */
export const ARRIVAL_ORBIT = {
  earthRadiusM,
  marsRadiusM,
  earthMu,
  marsMu,
  parkingAltitudeM,
  parkingPeriodS: parking.period,
  parkingOrbits: 3,
  parkingSpeedMps: parking.speed(parkingR),
  transferTimeS,
  marsLeadRad,
  departureExcessMps,
  arrivalExcessMps,
  tmiDeltaVMps: escape.speed - parking.speed(parkingR),
  capturePeriapsisM,
  captureApoapsisM,
  capturePeriodS: capture.period,
  captureDeltaVMps: approach.speed - capture.speed(captureR),
  deorbitPeriapsisM,
  deorbitDeltaVMps: capture.speed(apoapsisR) - descent.speed(apoapsisR),
  toEntryTimeS,
  entryAltitudeM,
  entrySpeedMps,
  entryAngleRad: -Math.acos((apoapsisR * descent.speed(apoapsisR)) / (entryR * entrySpeedMps)),
} as const;

/** Solve Kepler's equation from time, including the nonuniform motion near periapsis. */
function conicAt(orbit: { a: number; e: number; n: number }, mean: number) {
  const { a, e, n } = orbit;
  const open = e > 1;
  let anomaly = open ? Math.asinh(mean / e) : mean;
  for (let i = 0; i < 10 && e !== 0; i++) {
    const correction = open
      ? (e * Math.sinh(anomaly) - anomaly - mean) / (e * Math.cosh(anomaly) - 1)
      : (anomaly - e * Math.sin(anomaly) - mean) / (1 - e * Math.cos(anomaly));
    anomaly -= correction;
    if (Math.abs(correction) < 1e-13) break;
  }
  const c = open ? Math.cosh(anomaly) : Math.cos(anomaly);
  const s = open ? Math.sinh(anomaly) : Math.sin(anomaly);
  const rate = n / Math.abs(1 - e * c);
  const b = a * Math.sqrt(Math.abs(1 - e * e));
  return {
    x: a * (open ? e - c : c - e),
    y: b * s,
    vx: -a * s * rate,
    vy: b * c * rate,
  };
}

function unit(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function point(radius: number, angle: number) {
  return { x: radius * Math.cos(angle), y: radius * Math.sin(angle), z: 0 };
}

/** Solar chart in AU, north up, prograde counterclockwise. Fixed future intercept. */
export function transferAt(fraction: number) {
  const progress = unit(fraction);
  const seconds = progress * transferTimeS;
  const days = seconds / DAY;
  const state = conicAt(transfer, progress * Math.PI);
  const earthAngleRad = earth.n * seconds;
  const marsAngleRad = marsLeadRad + mars.n * seconds;
  const intercept = { x: -marsDistanceM / AU, y: 0, z: 0 };
  const earthPosition = point(1, earthAngleRad);
  const ship = { x: state.x / AU, y: state.y / AU, z: 0 };
  return {
    progress,
    days,
    months: days / (365.25 / 12),
    earthAngleRad,
    marsAngleRad,
    earth: earthPosition,
    mars: progress === 1 ? intercept : point(marsDistanceM / AU, marsAngleRad),
    ship: progress === 0 ? earthPosition : progress === 1 ? intercept : ship,
    intercept,
    headingRad: Math.atan2(state.vy, state.vx),
    speedMps: Math.hypot(state.vx, state.vy),
  };
}

export function transferPosition(progress: number) {
  return transferAt(progress).ship;
}

/** Planet-centred inertial chart. Ship coordinates are in radii of the named body. */
export interface ArrivalLocalPose {
  body: 'earth' | 'mars';
  ship: { x: number; y: number; z: number };
  headingRad: number;
  spinRad: number;
  altitudeM: number;
  speedMps: number;
}

function localPose(
  body: ArrivalLocalPose['body'],
  state: ReturnType<typeof conicAt>,
  orientation: number,
  spinRad: number
): ArrivalLocalPose {
  const radius = body === 'earth' ? earthRadiusM : marsRadiusM;
  const distance = Math.hypot(state.x, state.y);
  return {
    body,
    ship: point(distance / radius, orientation + Math.atan2(state.y, state.x)),
    headingRad: orientation + Math.atan2(state.vy, state.vx),
    spinRad,
    altitudeM: distance - radius,
    speedMps: Math.hypot(state.vx, state.vy),
  };
}

/**
 * Smooth ascent guide, not a thrust integration. Starts with the rotating pad
 * and matches both position and velocity at insertion into the parking circle.
 */
export function ascentAt(seconds: number, insertionS: number, injectionS: number): ArrivalLocalPose {
  const p = unit(seconds / insertionS);
  const rise = 1 - (1 - p) ** 3;
  const altitudeM = parkingAltitudeM * rise ** 2;
  const vertical = (6 * parkingAltitudeM * rise * (1 - p) ** 2) / insertionS;
  const rate = parking.n - earthSpin;
  const tangent = (earthRadiusM + altitudeM) * (earthSpin + rate * p ** 1.25);
  const remaining = insertionS * (earthSpin * (1 - p) + (rate * (1 - p ** 2.25)) / 2.25);
  const angle = escapeOrientation + parking.n * (insertionS - injectionS) - remaining;
  return {
    body: 'earth',
    ship: point(1 + altitudeM / earthRadiusM, angle),
    headingRad: angle + Math.atan2(tangent, vertical),
    spinRad: seconds * earthSpin,
    altitudeM,
    speedMps: Math.hypot(vertical, tangent),
  };
}

/** The prograde injection impulse opens the parking circle onto a departure hyperbola. */
export function earthOrbitAt(seconds: number, injectionS: number) {
  const t = seconds - injectionS;
  const orbit = t < 0 ? parking : escape;
  return localPose('earth', conicAt(orbit, t * orbit.n), escapeOrientation, seconds * earthSpin);
}

/** Capture at periapsis, coast to apoapsis, then lower the far end into the atmosphere. */
export function marsOrbitAt(secondsFromCapture: number) {
  const t = Math.min(secondsFromCapture, capture.period / 2 + toEntryTimeS);
  const fromApoapsis = t - capture.period / 2;
  const state =
    t < 0
      ? conicAt(approach, t * approach.n)
      : fromApoapsis < 0
        ? conicAt(capture, t * capture.n)
        : conicAt(descent, Math.PI + fromApoapsis * descent.n);
  return localPose('mars', state, approachOrientation, t * marsSpin);
}
