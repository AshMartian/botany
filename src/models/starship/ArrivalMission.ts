import { ARRIVAL_ORBIT } from './ArrivalOrbit';
import { REAL_MARS, REAL_MARS_VEHICLE, STANDARD_GRAVITY } from './PlanetFlightConfig';

const LB = 0.45359237;
const LBF = LB * STANDARD_GRAVITY;

/** NASA TM X-53639, Tables 1 and 4, standard J-2, uncrewed configuration.
 * The SA-516 study was a proposal. See docs/PIONEER_ARRIVAL_SCIENCE.md for
 * the distinction between study allowances and fictional vehicle choices. */
export const ARRIVAL_MISSION = {
  first: {
    propellantKg: 4598260 * LB,
    separatedKg: (325013 + 1400) * LB,
    transientKg: (32 + 120 + 1400 + 1770 + 6760) * LB,
    thrustN: 1522000 * LBF,
    ispSeconds: 264.5,
    centreLeadS: 4,
  },
  second: {
    propellantKg: 970000 * LB,
    separatedKg: (93031 + 7682 + 48) * LB,
    transientKg: (2720 + 1836 + 360) * LB,
    interstageKg: 9220 * LB,
    thrustN: 228915 * LBF,
    ispSeconds: 422.1,
    lowThrustN: 189113 * LBF,
    lowIspSeconds: 426.47,
    // Apollo 11 timing anchors for the simplified ascent.
    centreCutoffS: 460.6,
    mixtureShiftS: 498,
  },
  third: {
    propellantKg: 230000 * LB,
    separatedKg: 26108 * LB,
    instrumentUnitKg: 4050 * LB,
    transientKg: (122 + 4 + 360 + 127 + 18 + 94) * LB,
    coastLossKg: (39 + 3016 + 438 + 16 + 130) * LB,
    restartKg: (6 + 360) * LB,
    tailoffKg: 94 * LB,
    thrustN: 205000 * LBF,
    ispSeconds: 427,
    parkingDeltaVMps: 850,
    minimumReserveKg: 5000,
    restartMinS: 90 * 60,
    restartMaxS: 6 * 3600,
  },
  // Fictional forward stack, cooling and entry assumptions, all SI.
  fairingKg: 4000,
  adapterKg: 1000,
  bus: { dryKg: 1450, propellantKg: 550, ispSeconds: 300, correctionMps: 100, disposalMps: 30 },
  vehicle: { ...REAL_MARS_VEHICLE },
  cruiseLossFraction: 0.01,
  deorbitThrottle: 0.2,
  terminalAltitudeM: 6000,
  horizontalStopS: 40,
  touchdownMps: 1.5,
  terminalMarginFraction: 0.2,
};

type Mission = typeof ARRIVAL_MISSION;
type Orbit = { [K in keyof typeof ARRIVAL_ORBIT]: number };
const exhaustSpeed = (ispSeconds: number) => ispSeconds * STANDARD_GRAVITY;
const massAfter = (kg: number, deltaVMps: number, isp: number) =>
  kg * Math.exp(-deltaVMps / exhaustSpeed(isp));

function ascentBudget({ first, second }: Mission) {
  const flow = first.thrustN / exhaustSpeed(first.ispSeconds);
  const firstCutoff = (first.propellantKg / flow + first.centreLeadS) / 5;
  const secondStart = firstCutoff + 3.8;
  const highFlow = second.thrustN / exhaustSpeed(second.ispSeconds);
  const lowFlow = second.lowThrustN / exhaustSpeed(second.lowIspSeconds);
  const fiveEngines = second.centreCutoffS - secondStart;
  const fourEngines = second.mixtureShiftS - second.centreCutoffS;
  const remaining = second.propellantKg - (5 * fiveEngines + 4 * fourEngines) * highFlow;
  const secondCutoff = second.mixtureShiftS + remaining / (4 * lowFlow);
  return {
    firstCentreCutoff: firstCutoff - first.centreLeadS,
    firstCutoff,
    firstSeparation: firstCutoff + 0.7,
    secondStart,
    interstageRelease: firstCutoff + 30,
    secondCentreCutoff: second.centreCutoffS,
    secondCutoff,
    secondSeparation: secondCutoff + 0.8,
    thirdStart: secondCutoff + 4,
  };
}

/** Local horizontal and radial velocities in a non-rotating spherical frame.
 * Midpoint integration for finite TMI and lift-up entry. The callback returns
 * along-track and normal acceleration divided by speed. */
function arc(
  mu: number,
  r: number,
  u: number,
  w: number,
  rates: (t: number, radius: number, speed: number) => [number, number],
  target: (radius: number, speed: number) => number
) {
  const dt = 0.25;
  function derivative(t: number, radius: number, x: number, y: number) {
    const [tangent, normal] = rates(t, radius, Math.hypot(x, y));
    return [
      x * tangent - y * normal - (x * y) / radius,
      y * tangent + x * normal + (x * x - mu / radius) / radius,
    ];
  }
  let distance = target(r, Math.hypot(u, w));
  for (let t = 0; t < 1800; t += dt) {
    const [du, dw] = derivative(t, r, u, w);
    const halfW = w + (dt * dw) / 2;
    const [a, b] = derivative(t + dt / 2, r + (dt * w) / 2, u + (dt * du) / 2, halfW);
    const next = target(r + dt * halfW, Math.hypot(u + dt * a, w + dt * b));
    if (next <= 0) {
      const step = (dt * distance) / (distance - next);
      return { seconds: t + step, u: u + step * a, w: w + step * b };
    }
    r += dt * halfW;
    u += dt * a;
    w += dt * b;
    distance = next;
  }
  throw new RangeError('Arrival arc did not reach its target');
}

function departure(config: Mission, orbit: Orbit, attachedKg: number) {
  const { third, fairingKg } = config;
  const inertKg = third.separatedKg + third.instrumentUnitKg + attachedKg;
  const coastKg = third.coastLossKg + third.restartKg;
  const initialKg = inertKg + third.propellantKg + third.tailoffKg + coastKg + fairingKg;
  const parkingKg = massAfter(initialKg, third.parkingDeltaVMps, third.ispSeconds);
  const tmiStartKg = parkingKg - fairingKg - coastKg;
  const exhaust = exhaustSpeed(third.ispSeconds);
  const flow = third.thrustN / exhaust;
  const coastSeconds = orbit.parkingOrbits * orbit.parkingPeriodS;
  if (coastSeconds < third.restartMinS || coastSeconds > third.restartMaxS)
    throw new RangeError('S-IVB restart outside J-2 coast window');

  const { seconds } = arc(
    orbit.earthMu,
    orbit.earthRadiusM + orbit.parkingAltitudeM,
    orbit.parkingSpeedMps,
    0,
    (t, _, speed) => {
      const mass = tmiStartKg - flow * t;
      if (mass <= inertKg + third.tailoffKg) throw new RangeError('Insufficient S-IVB propellant');
      return [third.thrustN / (mass * speed), 0];
    },
    (r, speed) => orbit.departureExcessMps ** 2 + (2 * orbit.earthMu) / r - speed ** 2
  );
  const tmiEndKg = tmiStartKg - flow * seconds;
  const residualKg = tmiEndKg - inertKg - third.tailoffKg;
  if (residualKg < third.minimumReserveKg) throw new RangeError('S-IVB reserve exhausted');
  return {
    thirdWetKg: initialKg - attachedKg - fairingKg + third.transientKg,
    insertionSeconds: (initialKg - parkingKg) / flow,
    parkingKg,
    coastSeconds,
    tmiStartKg,
    tmiSeconds: seconds,
    tmiDeltaVMps: exhaust * Math.log(tmiStartKg / tmiEndKg),
    tmiEndKg,
    residualKg,
  };
}

function descent(config: Mission, orbit: Orbit, entryKg: number) {
  const { vehicle, terminalAltitudeM, horizontalStopS, touchdownMps } = config;
  const { marsMu, marsRadiusM, entryAltitudeM, entrySpeedMps, entryAngleRad } = orbit;
  const { surfaceDensity, scaleHeight } = REAL_MARS.atmosphere;
  const { seconds, u, w } = arc(
    marsMu,
    marsRadiusM + entryAltitudeM,
    entrySpeedMps * Math.cos(entryAngleRad),
    entrySpeedMps * Math.sin(entryAngleRad),
    (_, r, v) => {
      const rho = surfaceDensity * Math.exp((marsRadiusM - r) / scaleHeight);
      const factor = (0.5 * rho * v * vehicle.referenceArea) / entryKg;
      return [-factor * vehicle.dragCoefficient, factor * vehicle.liftCoefficient];
    },
    (r) => r - marsRadiusM - terminalAltitudeM
  );
  // Constant net vertical deceleration, brake horizontally first. Charge for
  // gravity throughout, with no further aerodynamic assistance once powered.
  const terminalSeconds = (2 * terminalAltitudeM) / (touchdownMps - w);
  const up = marsMu / marsRadiusM ** 2 + (-touchdownMps - w) / terminalSeconds;
  const braking = Math.hypot(u / horizontalStopS, up);
  const peakThrustN = entryKg * braking;
  if (terminalSeconds < horizontalStopS || peakThrustN > vehicle.thrustN)
    throw new RangeError('Insufficient terminal braking capability');
  const nominalMps = braking * horizontalStopS + up * (terminalSeconds - horizontalStopS);
  return {
    entrySeconds: seconds,
    terminalSeconds,
    ignitionSpeedMps: Math.hypot(u, w),
    peakThrustN,
    terminalDeltaVMps: nominalMps * (1 + config.terminalMarginFraction),
  };
}

export function arrivalMissionBudget(config = ARRIVAL_MISSION, orbit: Orbit = ARRIVAL_ORBIT) {
  const { first, second, vehicle, bus } = config;
  const shipKg = vehicle.dryMass + vehicle.fuelMass;
  const cruiseKg = shipKg + bus.dryKg + bus.propellantKg;
  const injectedKg = cruiseKg + config.adapterKg;
  const launch = departure(config, orbit, injectedKg);
  const launchKg =
    first.propellantKg +
    first.separatedKg +
    first.transientKg +
    second.propellantKg +
    second.separatedKg +
    second.transientKg +
    second.interstageKg +
    launch.thirdWetKg +
    config.fairingKg +
    injectedKg;
  const ascent = ascentBudget(config);
  // Charge the independent cruise bus for corrections at maximum stack mass.
  const detachedKg = massAfter(cruiseKg, bus.correctionMps, bus.ispSeconds) - shipKg;
  const busResidualKg = massAfter(detachedKg, bus.disposalMps, bus.ispSeconds) - bus.dryKg;
  if (busResidualKg < 0) throw new RangeError('Insufficient cruise bus propellant');
  const arrivalKg = shipKg - vehicle.fuelMass * config.cruiseLossFraction;
  const capturedKg = massAfter(arrivalKg, orbit.captureDeltaVMps, vehicle.ispSeconds);
  const entryKg = massAfter(capturedKg, orbit.deorbitDeltaVMps, vehicle.ispSeconds);
  const landing = descent(config, orbit, entryKg);
  const landedKg = massAfter(entryKg, landing.terminalDeltaVMps, vehicle.ispSeconds);
  if (landedKg < vehicle.dryMass) throw new RangeError('Insufficient Pioneer propellant');
  const flow = vehicle.thrustN / exhaustSpeed(vehicle.ispSeconds);
  return {
    ...launch,
    ...landing,
    ascent: { ...ascent, parkingInsertion: ascent.thirdStart + launch.insertionSeconds },
    launchKg,
    launchThrustToWeight: (5 * first.thrustN) / (launchKg * STANDARD_GRAVITY),
    injectedKg,
    cruiseKg,
    busResidualKg,
    arrivalKg,
    capturedKg,
    entryKg,
    landedKg,
    captureSeconds: (arrivalKg - capturedKg) / flow,
    deorbitSeconds: (capturedKg - entryKg) / (flow * config.deorbitThrottle),
    remainingPropellantFraction: (landedKg - vehicle.dryMass) / vehicle.fuelMass,
  };
}

export const ARRIVAL_BUDGET = arrivalMissionBudget();
