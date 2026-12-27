import type { DigCommand, LabSnapshot, LakeLayout, LakeStatistics } from './types';

const WIDTH = 96;
const HEIGHT = 64;
const CELL_SIZE = 2;
const GRAVITY = 3.71;
const CELL_AREA = CELL_SIZE * CELL_SIZE;
const CELLS = WIDTH * HEIGHT;
const COURANT = 0.4;
const MANNING = 0.035;
const MIN_BED = -8;
const SCHEMA = 'terraform-together/raised-lake';
const VERSION = 1;
const DONOR_MARGIN = 1 - 8 * Number.EPSILON;

type ModelSnapshot = Pick<LabSnapshot, 'layout' | 'bed' | 'depth' | 'flowX' | 'flowZ' | 'stats'>;

interface ModelSave {
  schema: typeof SCHEMA;
  version: typeof VERSION;
  layout: LakeLayout;
  time: number;
  steps: number;
  initialVolume: number;
  excavatedVolume: number;
  bed: number[];
  depth: number[];
  momentumX: number[];
  momentumZ: number[];
}

/** Fluxes are in face-normal coordinates; the two pressure corrections belong to each cell. */
interface Faces {
  mass: Float64Array;
  normal: Float64Array;
  tangent: Float64Array;
  pressureLeft: Float64Array;
  pressureRight: Float64Array;
}

function faces(length: number): Faces {
  return {
    mass: new Float64Array(length),
    normal: new Float64Array(length),
    tangent: new Float64Array(length),
    pressureLeft: new Float64Array(length),
    pressureRight: new Float64Array(length),
  };
}

function layout(): LakeLayout {
  return {
    width: WIDTH,
    height: HEIGHT,
    cellSize: CELL_SIZE,
    gravity: GRAVITY,
    lake: { x: 22, z: 32 },
    basin: { x: 70, z: 32 },
    guide: [36, 40, 44, 48, 52].map((x) => ({ x, z: 32 })),
    base: { minX: 64, maxX: 74, minZ: 29, maxZ: 35, floor: 1 },
  };
}

function originalBed(x: number, z: number): number {
  if (x < 2 || x >= WIDTH - 2 || z < 2 || z >= HEIGHT - 2) return 12;
  const lake = 1 + 0.018 * ((x - 22) ** 2 + (z - 32) ** 2);
  const basin = 0.5 + 0.007 * ((x - 70) ** 2 + (z - 32) ** 2);
  return Math.min(10, lake, basin);
}

/** Compensated sums keep small parcels visible beside the reservoir inventory. */
function sum(values: Float64Array): number {
  let total = 0;
  let correction = 0;
  for (const value of values) {
    const corrected = value - correction;
    const next = total + corrected;
    correction = next - total - corrected;
    total = next;
  }
  return total;
}

function ledgerTolerance(volume: number): number {
  return Math.max(1e-8, volume * 1e-11);
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function array(value: unknown, name: string): Float64Array {
  if (!Array.isArray(value) || value.length !== CELLS) throw new Error(`Invalid ${name} array`);
  for (let index = 0; index < CELLS; index++) {
    if (!finite(value[index])) throw new Error(`Nonfinite ${name}`);
  }
  return Float64Array.from(value);
}

function sameLayout(value: unknown): boolean {
  if (!object(value)) return false;
  const expected = layout();
  for (const key of ['width', 'height', 'cellSize', 'gravity'] as const) {
    if (value[key] !== expected[key]) return false;
  }
  for (const key of ['lake', 'basin', 'base'] as const) {
    const actual = value[key];
    if (!object(actual)) return false;
    for (const [field, number] of Object.entries(expected[key])) {
      if (actual[field] !== number) return false;
    }
  }
  if (!Array.isArray(value.guide) || value.guide.length !== expected.guide.length) return false;
  return value.guide.every(
    (point: unknown, index: number) =>
      object(point) && point.x === expected.guide[index].x && point.z === expected.guide[index].z
  );
}

/**
 * Isolated, first-order full shallow-water experiment (metres, seconds, m³).
 * Cell coordinates are indices; cellSize converts horizontal distances to metres.
 * Authority is Float64 depth and depth-integrated momenta h*u, h*v. No dry-depth cutoff.
 */
export class HydroModel {
  private readonly bed = new Float64Array(CELLS);
  private readonly depth = new Float64Array(CELLS);
  private readonly momentumX = new Float64Array(CELLS);
  private readonly momentumZ = new Float64Array(CELLS);
  private readonly lakeMask = new Uint8Array(CELLS);
  private readonly xFaces = faces((WIDTH + 1) * HEIGHT);
  private readonly zFaces = faces(WIDTH * (HEIGHT + 1));
  private readonly outgoing = new Float64Array(CELLS);
  private readonly incoming = new Float64Array(CELLS);
  private readonly donor = new Float64Array(CELLS);
  private readonly changeX = new Float64Array(CELLS);
  private readonly changeZ = new Float64Array(CELLS);
  private time = 0;
  private steps = 0;
  private initialVolume = 0;
  private excavatedVolume = 0;

  private constructor() {
    for (let z = 0; z < HEIGHT; z++) {
      for (let x = 0; x < WIDTH; x++) {
        const index = z * WIDTH + x;
        this.bed[index] = originalBed(x, z);
        // The downstream depression is initially dry, even below the source lake's level.
        this.depth[index] = x < 40 ? Math.max(0, 6 - this.bed[index]) : 0;
        this.lakeMask[index] = this.depth[index] > 0 ? 1 : 0;
      }
    }
    this.initialVolume = sum(this.depth) * CELL_AREA;
  }

  static create(): HydroModel {
    return new HydroModel();
  }

  /** The layout returned to callers is a copy, never mutable solver geometry. */
  get layout(): LakeLayout {
    return layout();
  }

  static restore(save: unknown): HydroModel {
    if (!object(save) || save.schema !== SCHEMA || save.version !== VERSION) {
      throw new Error('Unsupported raised-lake save');
    }
    if (!sameLayout(save.layout)) throw new Error('Incompatible raised-lake layout');
    if (
      !finite(save.time) ||
      save.time < 0 ||
      !finite(save.steps) ||
      !Number.isSafeInteger(save.steps) ||
      save.steps < 0
    ) {
      throw new Error('Invalid simulation clock');
    }
    if (
      !finite(save.initialVolume) ||
      save.initialVolume <= 0 ||
      !finite(save.excavatedVolume) ||
      save.excavatedVolume < 0
    ) {
      throw new Error('Invalid volume ledger');
    }
    const model = new HydroModel();
    const tolerance = ledgerTolerance(model.initialVolume);
    if (Math.abs(save.initialVolume - model.initialVolume) > tolerance) {
      throw new Error('Initial water ledger mismatch');
    }
    const bed = array(save.bed, 'bed');
    const depth = array(save.depth, 'depth');
    const momentumX = array(save.momentumX, 'momentumX');
    const momentumZ = array(save.momentumZ, 'momentumZ');
    let excavated = 0;
    for (let z = 0; z < HEIGHT; z++) {
      for (let x = 0; x < WIDTH; x++) {
        const index = z * WIDTH + x;
        const original = originalBed(x, z);
        const rim = x < 2 || x >= WIDTH - 2 || z < 2 || z >= HEIGHT - 2;
        if (bed[index] < MIN_BED || bed[index] > original || (rim && bed[index] !== original)) {
          throw new Error('Invalid excavated bed');
        }
        if (
          depth[index] < 0 ||
          (depth[index] === 0 && (momentumX[index] !== 0 || momentumZ[index] !== 0))
        ) {
          throw new Error('Invalid water state');
        }
        if (depth[index] > 0) {
          const u = momentumX[index] / depth[index];
          const v = momentumZ[index] / depth[index];
          if (
            !Number.isFinite(u) ||
            !Number.isFinite(v) ||
            !Number.isFinite(depth[index] * (u * u + v * v))
          ) {
            throw new Error('Invalid water momentum');
          }
        }
        excavated += (original - bed[index]) * CELL_AREA;
      }
    }
    if (Math.abs(sum(depth) * CELL_AREA - model.initialVolume) > tolerance) {
      throw new Error('Water ledger mismatch');
    }
    if (Math.abs(excavated - save.excavatedVolume) > ledgerTolerance(excavated)) {
      throw new Error('Excavation ledger mismatch');
    }
    model.bed.set(bed);
    model.depth.set(depth);
    model.momentumX.set(momentumX);
    model.momentumZ.set(momentumZ);
    model.time = save.time;
    model.steps = save.steps;
    model.excavatedVolume = save.excavatedVolume;
    return model;
  }

  /**
   * Lowering terrain preserves the water depth (hence volume) and momentum in every cell.
   * It creates empty capacity below the old water surface; no water follows a visual waterline.
   */
  dig(command: DigCommand): number {
    if (
      !object(command) ||
      !finite(command.x) ||
      !finite(command.z) ||
      !finite(command.radius) ||
      !finite(command.amount) ||
      command.x < 2 ||
      command.x > WIDTH - 3 ||
      command.z < 2 ||
      command.z > HEIGHT - 3 ||
      command.radius <= 0 ||
      command.radius > 12 ||
      command.amount <= 0 ||
      command.amount > 4
    ) {
      throw new Error('Dig needs an interior cell, radius (0,12] cells and amount (0,4] metres');
    }
    const minX = Math.max(2, Math.ceil(command.x - command.radius));
    const maxX = Math.min(WIDTH - 3, Math.floor(command.x + command.radius));
    const minZ = Math.max(2, Math.ceil(command.z - command.radius));
    const maxZ = Math.min(HEIGHT - 3, Math.floor(command.z + command.radius));
    let changed = 0;
    let excavated = 0;
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        if ((x - command.x) ** 2 + (z - command.z) ** 2 > command.radius ** 2) continue;
        const index = z * WIDTH + x;
        const next = Math.max(MIN_BED, this.bed[index] - command.amount);
        if (next === this.bed[index]) continue;
        excavated += (this.bed[index] - next) * CELL_AREA;
        this.bed[index] = next;
        changed++;
      }
    }
    this.excavatedVolume += excavated;
    return changed;
  }

  /** Returns actual simulated seconds; budget exhaustion never pretends time was advanced. */
  advance(seconds: number, maxSubsteps = 128): number {
    if (
      !finite(seconds) ||
      seconds < 0 ||
      !Number.isSafeInteger(maxSubsteps) ||
      maxSubsteps < 0 ||
      maxSubsteps > 4096
    ) {
      throw new Error('Invalid simulation interval or substep budget');
    }
    if (!Number.isFinite(this.time + seconds)) throw new Error('Simulation clock overflow');
    let advanced = 0;
    for (let count = 0; count < maxSubsteps && advanced < seconds; count++) {
      const remaining = seconds - advanced;
      const dt = Math.min(remaining, this.stableStep());
      if (!(dt > 0) || !Number.isFinite(dt)) throw new Error('Invalid hydraulic timestep');
      this.step(dt);
      this.time += dt;
      this.steps++;
      advanced = dt === remaining ? seconds : advanced + dt;
    }
    return advanced;
  }

  snapshot(): ModelSnapshot {
    const depth = Float32Array.from(this.depth);
    const flowX = new Float32Array(CELLS);
    const flowZ = new Float32Array(CELLS);
    for (let index = 0; index < CELLS; index++) {
      if (this.depth[index] === 0) continue;
      flowX[index] = this.momentumX[index] / this.depth[index];
      flowZ[index] = this.momentumZ[index] / this.depth[index];
    }
    return {
      layout: layout(),
      bed: Float32Array.from(this.bed),
      depth,
      flowX,
      flowZ,
      stats: this.statistics(),
    };
  }

  serialize(): ModelSave {
    return {
      schema: SCHEMA,
      version: VERSION,
      layout: layout(),
      time: this.time,
      steps: this.steps,
      initialVolume: this.initialVolume,
      excavatedVolume: this.excavatedVolume,
      bed: Array.from(this.bed),
      depth: Array.from(this.depth),
      momentumX: Array.from(this.momentumX),
      momentumZ: Array.from(this.momentumZ),
    };
  }

  private statistics(): LakeStatistics {
    let lakeVolume = 0;
    let weightedLevel = 0;
    let lakeWeight = 0;
    let basinVolume = 0;
    let maxDepth = 0;
    let baseDepth = 0;
    const base = layout().base;
    for (let z = 0; z < HEIGHT; z++) {
      for (let x = 0; x < WIDTH; x++) {
        const index = z * WIDTH + x;
        const h = this.depth[index];
        maxDepth = Math.max(maxDepth, h);
        if (x < 42) lakeVolume += h * CELL_AREA;
        else basinVolume += h * CELL_AREA;
        if (this.lakeMask[index]) {
          weightedLevel += h * (this.bed[index] + h);
          lakeWeight += h;
        }
        if (h > 0 && x >= base.minX && x <= base.maxX && z >= base.minZ && z <= base.maxZ) {
          baseDepth = Math.max(baseDepth, this.bed[index] + h - base.floor);
        }
      }
    }
    const volume = sum(this.depth) * CELL_AREA;
    return {
      time: this.time,
      initialVolume: this.initialVolume,
      volume,
      volumeError: volume - this.initialVolume,
      lakeVolume,
      basinVolume,
      lakeLevel: lakeWeight > 0 ? weightedLevel / lakeWeight : 0,
      baseDepth,
      maxDepth,
      excavatedVolume: this.excavatedVolume,
      steps: this.steps,
    };
  }

  private stableStep(): number {
    let xSpeed = 0;
    let zSpeed = 0;
    for (let index = 0; index < CELLS; index++) {
      const h = this.depth[index];
      if (h === 0) continue;
      const wave = Math.sqrt(GRAVITY * h);
      xSpeed = Math.max(xSpeed, Math.abs(this.momentumX[index] / h) + wave);
      zSpeed = Math.max(zSpeed, Math.abs(this.momentumZ[index] / h) + wave);
    }
    return xSpeed + zSpeed > 0 ? (COURANT * CELL_SIZE) / (xSpeed + zSpeed) : 1;
  }

  private flux(
    target: Faces,
    face: number,
    left: number,
    right: number,
    xAxis: boolean,
    reflectLeft = false,
    reflectRight = false
  ): void {
    const leftDepth = this.depth[left];
    const rightDepth = this.depth[right];
    const normal = xAxis ? this.momentumX : this.momentumZ;
    const tangent = xAxis ? this.momentumZ : this.momentumX;
    const uLeft = leftDepth > 0 ? (normal[left] / leftDepth) * (reflectLeft ? -1 : 1) : 0;
    const uRight = rightDepth > 0 ? (normal[right] / rightDepth) * (reflectRight ? -1 : 1) : 0;
    const vLeft = leftDepth > 0 ? tangent[left] / leftDepth : 0;
    const vRight = rightDepth > 0 ? tangent[right] / rightDepth : 0;
    const sill = Math.max(this.bed[left], this.bed[right]);
    const hLeft = Math.max(0, leftDepth + this.bed[left] - sill);
    const hRight = Math.max(0, rightDepth + this.bed[right] - sill);
    const qLeft = hLeft * uLeft;
    const qRight = hRight * uRight;
    const pLeft = 0.5 * GRAVITY * hLeft * hLeft;
    const pRight = 0.5 * GRAVITY * hRight * hRight;
    const lower = Math.min(
      0,
      uLeft - Math.sqrt(GRAVITY * hLeft),
      uRight - Math.sqrt(GRAVITY * hRight)
    );
    const upper = Math.max(
      0,
      uLeft + Math.sqrt(GRAVITY * hLeft),
      uRight + Math.sqrt(GRAVITY * hRight)
    );
    const range = upper - lower;
    if (range > 0) {
      // HLL flux for full conservative SWE, including both momentum-advection terms.
      const product = lower * upper;
      target.mass[face] = (upper * qLeft - lower * qRight + product * (hRight - hLeft)) / range;
      target.normal[face] =
        (upper * (qLeft * uLeft + pLeft) -
          lower * (qRight * uRight + pRight) +
          product * (qRight - qLeft)) /
        range;
      target.tangent[face] =
        (upper * qLeft * vLeft -
          lower * qRight * vRight +
          product * (hRight * vRight - hLeft * vLeft)) /
        range;
    } else {
      target.mass[face] = 0;
      target.normal[face] = 0;
      target.tangent[face] = 0;
    }
    // Audusse hydrostatic source corrections make each resting cell see equal pressure on both sides.
    target.pressureLeft[face] = 0.5 * GRAVITY * (leftDepth * leftDepth - hLeft * hLeft);
    target.pressureRight[face] = 0.5 * GRAVITY * (rightDepth * rightDepth - hRight * hRight);
  }

  private step(dt: number): void {
    const ratio = dt / CELL_SIZE;
    this.outgoing.fill(0);
    this.incoming.fill(0);
    this.changeX.fill(0);
    this.changeZ.fill(0);
    for (let z = 0; z < HEIGHT; z++) {
      for (let x = 0; x <= WIDTH; x++) {
        const face = z * (WIDTH + 1) + x;
        const left = z * WIDTH + Math.max(0, x - 1);
        const right = z * WIDTH + Math.min(WIDTH - 1, x);
        this.flux(this.xFaces, face, left, right, true, x === 0, x === WIDTH);
        const mass = this.xFaces.mass[face];
        if (mass > 0 && x > 0) this.outgoing[left] += mass;
        if (mass < 0 && x < WIDTH) this.outgoing[right] -= mass;
      }
    }
    for (let z = 0; z <= HEIGHT; z++) {
      for (let x = 0; x < WIDTH; x++) {
        const face = z * WIDTH + x;
        const left = Math.max(0, z - 1) * WIDTH + x;
        const right = Math.min(HEIGHT - 1, z) * WIDTH + x;
        this.flux(this.zFaces, face, left, right, false, z === 0, z === HEIGHT);
        const mass = this.zFaces.mass[face];
        if (mass > 0 && z > 0) this.outgoing[left] += mass;
        if (mass < 0 && z < HEIGHT) this.outgoing[right] -= mass;
      }
    }
    for (let index = 0; index < CELLS; index++) {
      const requested = ratio * this.outgoing[index];
      this.donor[index] =
        requested > this.depth[index] ? (this.depth[index] / requested) * DONOR_MARGIN : 1;
    }
    this.outgoing.fill(0);
    for (let z = 0; z < HEIGHT; z++) {
      for (let x = 0; x <= WIDTH; x++) {
        this.transfer(
          this.xFaces,
          z * (WIDTH + 1) + x,
          x > 0 ? z * WIDTH + x - 1 : -1,
          x < WIDTH ? z * WIDTH + x : -1,
          true,
          ratio
        );
      }
    }
    for (let z = 0; z <= HEIGHT; z++) {
      for (let x = 0; x < WIDTH; x++) {
        this.transfer(
          this.zFaces,
          z * WIDTH + x,
          z > 0 ? (z - 1) * WIDTH + x : -1,
          z < HEIGHT ? z * WIDTH + x : -1,
          false,
          ratio
        );
      }
    }
    for (let index = 0; index < CELLS; index++) {
      const h = this.depth[index] - this.outgoing[index] + this.incoming[index];
      let qx = this.momentumX[index] + this.changeX[index];
      let qz = this.momentumZ[index] + this.changeZ[index];
      if (h > 0 && (qx !== 0 || qz !== 0)) {
        // Exact local decay for quadratic Manning drag with depth held over this split source step.
        const speed = Math.hypot(qx, qz) / h;
        const drag = 1 + (GRAVITY * MANNING * MANNING * dt * speed) / Math.pow(h, 4 / 3);
        qx /= drag;
        qz /= drag;
      }
      if (!Number.isFinite(h) || h < 0 || !Number.isFinite(qx) || !Number.isFinite(qz)) {
        throw new Error('Invalid hydraulic state; no water was discarded');
      }
      // Reuse scratch buffers as next state; a failed validation cannot half-commit a transfer.
      this.incoming[index] = h;
      this.changeX[index] = qx;
      this.changeZ[index] = qz;
    }
    this.depth.set(this.incoming);
    this.momentumX.set(this.changeX);
    this.momentumZ.set(this.changeZ);
  }

  private transfer(
    source: Faces,
    face: number,
    left: number,
    right: number,
    xAxis: boolean,
    ratio: number
  ): void {
    const flux = source.mass[face];
    const donorIndex = flux > 0 ? left : right;
    const scale = donorIndex >= 0 ? this.donor[donorIndex] : 1;
    const mass = ratio * flux * scale;
    const normal = ratio * source.normal[face] * scale;
    const tangent = ratio * source.tangent[face] * scale;
    const changeNormal = xAxis ? this.changeX : this.changeZ;
    const changeTangent = xAxis ? this.changeZ : this.changeX;
    if (left >= 0) {
      if (mass >= 0) this.outgoing[left] += mass;
      else this.incoming[left] -= mass;
      changeNormal[left] -= normal + ratio * source.pressureLeft[face];
      changeTangent[left] -= tangent;
    }
    if (right >= 0) {
      if (mass >= 0) this.incoming[right] += mass;
      else this.outgoing[right] -= mass;
      changeNormal[right] += normal + ratio * source.pressureRight[face];
      changeTangent[right] += tangent;
    }
  }
}
