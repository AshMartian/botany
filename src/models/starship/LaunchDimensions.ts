/**
 * Assembly datums for this alternate-history stack. All lengths in model metres,
 * +Y along thrust, +X starboard, +Z hatch. Neither the orbital map's diagram
 * scale nor the flight simulation's metres per terrain unit belongs here.
 */
export const SATURN = {
  stageY: [0, 43, 70],
  barrelDiameter: 10.1,
  upperDiameter: 6.6,
  // The taper leaves with S-II. Clear its lip before firing the nested J-2.
  taperTopY: 75.4,
  deckY: 97.4,
  busY: 97.9,
  couplingY: 100,
  // Outer radius at each stack station. Keep full bore past the folded tips.
  fairing: [
    [97.4, 3.3],
    [104.3, 3.3],
    [105.2, 3.22],
    [106.2, 2.99],
    [107.2, 2.62],
    [108.2, 2.08],
    [109.2, 1.37],
    [110.25, 0.38],
    [110.45, 0.16],
    [110.5, 0],
  ],
  wall: 0.08,
} as const;

export const PIONEER_MOUNT = {
  // Root is the landing datum. The coupling bears on the aft thrust ring.
  socketY: 1.4,
  aperture: 1.08,
  radius: 1.18,
  wingRootX: 1.1,
  wingRootZ: -0.32,
  hingeX: 2.08,
  // 90° still clips the shell. Curl inwards to fit a 5.8 m payload envelope.
  foldRadians: (108 * Math.PI) / 180,
} as const;

export interface NozzleBank {
  /** Exit plane in the owning stage's local frame, with X/Z bell centres. */
  y: number;
  centres: readonly (readonly [number, number])[];
  diameter: number;
  height: number;
}

export const SATURN_NOZZLES = [
  {
    y: 0,
    centres: [
      [0, 0],
      [-2.55, -2.55],
      [2.55, -2.55],
      [-2.55, 2.55],
      [2.55, 2.55],
    ],
    diameter: 2.55,
    height: 3.2,
  },
  {
    y: 0.3,
    centres: [
      [0, 0],
      [-2.55, 0],
      [2.55, 0],
      [0, -2.55],
      [0, 2.55],
    ],
    diameter: 1.75,
    height: 2.2,
  },
  { y: 1.1, centres: [[0, 0]], diameter: 2.15, height: 3.5 },
] as const satisfies readonly NozzleBank[];

export const PIONEER_NOZZLES = {
  y: 0.98,
  centres: [
    [0, -0.47],
    [-0.56, 0.37],
    [0.56, 0.37],
  ],
  diameter: 0.69,
  height: 0.56,
} as const satisfies NozzleBank;

export const BUS_NOZZLES = {
  y: 0,
  centres: [
    [-1.86, 0],
    [1.86, 0],
    [0, -1.86],
    [0, 1.86],
  ],
  diameter: 0.24,
  height: 0.35,
} as const satisfies NozzleBank;
