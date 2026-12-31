/** Deliberately compressed mission chronology; the transfer is a diagram, not a scale model. */
export const ARRIVAL_DURATION = 40;
export const ARRIVAL_PHASES = [
  {
    start: 0,
    end: 9,
    title: '1986 · A new frontier',
    detail: 'Saturn V / Pioneer · Robotic Mars Initiative',
  },
  { start: 9, end: 14, title: 'S-IC separation', detail: 'First stage away · S-II ignition' },
  { start: 14, end: 18, title: 'S-II separation', detail: 'Third stage · Departing Earth' },
  {
    start: 18,
    end: 22,
    title: 'Pioneer, flying free',
    detail: 'Terra A aboard · No crew, no life support',
  },
  {
    start: 22,
    end: 30,
    title: 'Earth → Mars',
    detail: 'Transfer diagram · Months compressed · Distances not to scale',
  },
  {
    start: 30,
    end: 36,
    title: 'Mars atmospheric entry',
    detail: 'Ceramic belly forward · Aerodynamic braking',
  },
  {
    start: 36,
    end: 40,
    title: 'Landing configuration',
    detail: 'Rotate upright · Deploy fins and landing supports',
  },
] as const;

export function arrivalPhaseAt(seconds: number) {
  const time = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return (
    ARRIVAL_PHASES.find((phase) => time < phase.end) ?? ARRIVAL_PHASES[ARRIVAL_PHASES.length - 1]
  );
}

export function arrivalProgress(seconds: number, start: number, end: number): number {
  return Math.min(1, Math.max(0, (seconds - start) / (end - start)));
}

/** Smoothstep gives the attitude changes a readable hold at each end. */
export function arrivalEase(progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  return p * p * (3 - 2 * p);
}

export function transferPosition(progress: number): { x: number; y: number; z: number } {
  const p = Math.max(0, Math.min(1, progress));
  return { x: -65 + 130 * p, y: 46 * Math.sin(Math.PI * p), z: 0 };
}
