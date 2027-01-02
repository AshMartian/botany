import { ARRIVAL_BUDGET as budget } from './ArrivalMission';
import {
  ARRIVAL_ORBIT as orbit,
  ascentAt,
  earthOrbitAt,
  marsOrbitAt,
  transferAt,
} from './ArrivalOrbit';

export { transferPosition } from './ArrivalOrbit';

/** Screen seconds. The survey interrupts the film indefinitely, never the player's clock. */
export const ARRIVAL_TIMES = {
  liftoff: 1,
  firstCutoff: 8.9,
  firstSeparation: 9,
  secondStart: 9.5,
  secondCutoff: 13.88,
  secondSeparation: 14,
  thirdStart: 14.8,
  ascentChart: 16.1,
  parking: 18,
  fairingOpen: 18,
  fairingRelease: 18.7,
  parkingChart: 19.65,
  tmi: 27,
  escape: 29,
  shipRelease: 29.4,
  escapeChart: 31.5,
  departure: 33.5,
  coast: 35.5,
  intercept: 48.5,
  approach: 49.5,
  busRelease: 51,
  insertion: 53,
  captured: 55,
  orbitHold: 56.6,
  survey: 57,
  deorbitEnd: 57.75,
  entry: 60,
  landing: 66,
  end: 70,
} as const;
const t = ARRIVAL_TIMES;
export const ARRIVAL_SURVEY_TIME = t.survey;
export const ARRIVAL_DURATION = t.end;

export const ARRIVAL_PHASES = [
  {
    id: 'launch',
    start: 0,
    end: t.firstSeparation,
    title: '1986 · A new frontier',
    detail: 'Saturn V / Pioneer · Robotic Mars Initiative',
  },
  {
    id: 'sic',
    start: t.firstSeparation,
    end: t.secondSeparation,
    title: 'S-IC separation',
    detail: 'First stage away · S-II ignition',
  },
  {
    id: 'sii',
    start: t.secondSeparation,
    end: t.ascentChart,
    title: 'S-II separation',
    detail: 'Second stage away · S-IVB first burn',
  },
  {
    id: 'ascent',
    start: t.ascentChart,
    end: t.parking,
    title: 'Ascent to orbit',
    detail: 'S-IVB · Insertion at 185 km',
  },
  {
    id: 'parking',
    start: t.parking,
    end: t.tmi,
    title: 'Earth parking orbit',
    detail: '185 km · Time accelerated · Craft enlarged',
  },
  {
    id: 'tmi',
    start: t.tmi,
    end: t.escape,
    title: 'Trans-Mars injection',
    detail: 'S-IVB restart · Prograde burn',
  },
  {
    id: 'escape',
    start: t.escape,
    end: t.escapeChart,
    title: 'Earth escape',
    detail: 'Pioneer and Terra A · Third stage away',
  },
  {
    id: 'outbound',
    start: t.escapeChart,
    end: t.departure,
    title: 'Earth escape',
    detail: 'Hyperbolic departure · Engines off',
  },
  {
    id: 'departure',
    start: t.departure,
    end: t.coast,
    title: 'Earth → Mars',
    detail: 'Mars leads by 44° · Dots mark planets · Symbols enlarged',
  },
  {
    id: 'coast',
    start: t.coast,
    end: t.intercept,
    title: 'Idealized Hohmann transfer',
    detail: 'Bodies and craft enlarged',
  },
  {
    id: 'intercept',
    start: t.intercept,
    end: t.approach,
    title: 'Mars intercept',
    detail: 'Bodies and craft enlarged',
  },
  {
    id: 'inbound',
    start: t.approach,
    end: t.busRelease,
    title: 'Mars approach',
    detail: 'Inbound trajectory · 300 km periapsis',
  },
  {
    id: 'approach',
    start: t.busRelease,
    end: t.insertion,
    title: 'Mars approach',
    detail: 'Cruise stage away · Turn for braking',
  },
  {
    id: 'insertion',
    start: t.insertion,
    end: t.captured,
    title: 'Mars orbit insertion',
    detail: 'Retrograde burn · 300 km above Mars',
  },
  {
    id: 'captured',
    start: t.captured,
    end: t.survey,
    title: 'Mars orbit established',
    detail: '300 × 10,000 km · Coast to apoapsis · Craft enlarged',
  },
  {
    id: 'deorbit',
    start: t.survey,
    end: t.entry,
    title: 'Deorbit',
    detail: 'Brake at apoapsis for entry · Craft enlarged',
  },
  {
    id: 'entry',
    start: t.entry,
    end: t.landing,
    title: 'Mars atmospheric entry',
    detail: 'Ceramic belly forward · Aerodynamic braking',
  },
  {
    id: 'landing',
    start: t.landing,
    end: t.end,
    title: 'Landing configuration',
    detail: 'Rotate upright · Deploy fins and landing supports',
  },
] as const;
type Phase = (typeof ARRIVAL_PHASES)[number];

export function arrivalPhaseAt(seconds: number): Phase {
  const time = Number.isFinite(seconds) ? seconds : 0;
  return (
    ARRIVAL_PHASES.find((phase) => time < phase.end) ?? ARRIVAL_PHASES[ARRIVAL_PHASES.length - 1]
  );
}

export function arrivalProgress(seconds: number, start: number, end: number) {
  return Math.min(1, Math.max(0, (seconds - start) / (end - start)));
}

/** Ease camera and mechanism motions only. Never ease an orbital anomaly. */
export function arrivalEase(progress: number) {
  const p = Math.max(0, Math.min(1, progress));
  return p * p * (3 - 2 * p);
}

const { ascent } = budget;
const ignition = ascent.parkingInsertion + budget.coastSeconds;
const injection = ignition + budget.tmiSeconds / 2;
const capture = injection + orbit.transferTimeS;
const apoapsis = capture + orbit.capturePeriodS / 2;
const deorbitStart = apoapsis - budget.deorbitSeconds / 2;
const entry = apoapsis + orbit.toEntryTimeS;
const chartSecondsPerMissionSecond = (t.intercept - t.coast) / orbit.transferTimeS;

// Seconds from launch. The local escape and approach close-ups occupy the first
// 30 and final 20 minutes *within* the transfer. The solar chart holds its
// launch/intercept geometry for orientation without double-counting that time.
const clock = [
  [t.liftoff, 0],
  [t.firstCutoff, ascent.firstCutoff],
  [t.firstSeparation, ascent.firstSeparation],
  [t.secondStart, ascent.secondStart],
  [t.secondCutoff, ascent.secondCutoff],
  [t.secondSeparation, ascent.secondSeparation],
  [t.thirdStart, ascent.thirdStart],
  [t.parking, ascent.parkingInsertion],
  // Show the fairing deployment at insertion before advancing orbital time.
  // Hold each end of the wide shot for one maximum playback step so the
  // entire three circuits remain visible even across a slow frame.
  [t.parkingChart + 0.25, ascent.parkingInsertion],
  [t.tmi - 0.25, ignition],
  [t.tmi, ignition],
  [t.escape, ignition + budget.tmiSeconds],
  [t.escapeChart, injection + 420],
  [t.departure, injection + 1800],
  [t.coast + 1800 * chartSecondsPerMissionSecond, injection + 1800],
  [t.intercept - 1200 * chartSecondsPerMissionSecond, capture - 1200],
  [t.approach, capture - 1200],
  [t.busRelease, capture - 160],
  [t.insertion, capture - budget.captureSeconds / 2],
  [t.captured, capture + budget.captureSeconds / 2],
  [t.orbitHold, deorbitStart],
  [t.survey, deorbitStart],
  [t.deorbitEnd, apoapsis + budget.deorbitSeconds / 2],
  [t.entry, entry],
  [t.landing, entry + budget.entrySeconds],
  [t.end, entry + budget.entrySeconds + budget.terminalSeconds],
] as const;

function missionTimeAt(seconds: number) {
  for (let i = 1; i < clock.length; i++) {
    const [end, after] = clock[i];
    if (seconds > end) continue;
    const [start, before] = clock[i - 1];
    return before + (after - before) * arrivalProgress(seconds, start, end);
  }
  return clock[clock.length - 1][1];
}

function burnAt(seconds: number) {
  if (seconds > 0 && seconds < t.firstCutoff) return 'sic';
  if (seconds >= t.secondStart && seconds < t.secondCutoff) return 'sii';
  if (seconds >= t.thirdStart && seconds < t.parking) return 'sivb';
  if (seconds >= t.tmi && seconds < t.escape) return 'tmi';
  if (seconds >= t.insertion && seconds < t.captured) return 'insertion';
  if (seconds >= t.survey && seconds < t.deorbitEnd) return 'deorbit';
  if (seconds >= t.landing && seconds < t.end) return 'landing';
  return null;
}

function localAt(seconds: number, mission: number) {
  if (seconds < t.parking) return ascentAt(mission, ascent.parkingInsertion, injection);
  if (seconds < t.departure) return earthOrbitAt(mission, injection);
  if (seconds >= t.approach && seconds < t.entry) return marsOrbitAt(mission - capture);
  return null;
}

function caption(phase: Phase, time: number, parkingOrbit: number, transfer: ReturnType<typeof transferAt>) {
  if (phase.id === 'parking') {
    if (time < t.parkingChart) return '185 km · Payload fairing separation';
    return `Orbit ${parkingOrbit}/${orbit.parkingOrbits} · ${phase.detail}`;
  }
  if (phase.id === 'coast') {
    const months = Math.floor(transfer.months);
    return `${months} ${months === 1 ? 'month' : 'months'} elapsed · ${phase.detail}`;
  }
  if (phase.id === 'intercept') {
    return `${transfer.months.toFixed(1)} months · ${Math.round(transfer.days)} days · ${phase.detail}`;
  }
  return phase.detail;
}

/**
 * Pure seekable frame. Compare both title and detail for the caption callback.
 * Coordinates are in AU on the solar chart and body radii on a local chart.
 * Pass 'launch' to sample the final bound orbit at the survey boundary.
 */
export function arrivalFrameAt(seconds: number, segment?: 'launch' | 'entry') {
  const start = segment === 'entry' ? t.survey : 0;
  const end = segment === 'launch' ? t.survey : t.end;
  const time = Math.min(end, Math.max(start, Number.isFinite(seconds) ? seconds : start));
  const held = segment === 'launch' && time === t.survey;
  const phase = arrivalPhaseAt(held ? t.orbitHold : time);
  const missionSeconds = missionTimeAt(time);
  const parkingOrbit = Math.min(
    orbit.parkingOrbits,
    1 + Math.floor(orbit.parkingOrbits * arrivalProgress(missionSeconds, ascent.parkingInsertion, ignition))
  );
  const transfer = transferAt(arrivalProgress(time, t.coast, t.intercept));
  return {
    phase,
    progress: arrivalProgress(time, phase.start, phase.end),
    title: phase.title,
    detail: caption(phase, time, parkingOrbit, transfer),
    missionSeconds,
    parkingOrbit,
    transfer,
    local: localAt(time, missionSeconds),
    burn: held ? null : burnAt(time),
  };
}
export type ArrivalFrame = ReturnType<typeof arrivalFrameAt>;
