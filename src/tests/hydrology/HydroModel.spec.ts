import { describe, expect, it } from 'vitest';
import { HydroModel } from '../../prototypes/raisedLake/HydroModel';

function run(model: HydroModel, seconds: number): void {
  let remaining = seconds;
  while (remaining > 1e-10) {
    const advanced = model.advance(remaining, 4096);
    expect(advanced).toBeGreaterThan(0);
    remaining -= advanced;
  }
}

function cutOutlet(model: HydroModel): void {
  for (const point of model.layout.guide) model.dig({ ...point, radius: 2.5, amount: 3 });
}

function expectConserved(model: HydroModel): void {
  const save = model.serialize();
  const stats = model.snapshot().stats;
  expect(Math.abs(stats.volumeError)).toBeLessThan(1e-7);
  expect(stats.volume).toBeCloseTo(stats.initialVolume, 7);
  expect(save.depth.every((depth) => Number.isFinite(depth) && depth >= 0)).toBe(true);
  expect(save.momentumX.every(Number.isFinite)).toBe(true);
  expect(save.momentumZ.every(Number.isFinite)).toBe(true);
}

describe('isolated raised-lake finite-volume model', () => {
  it('keeps an irregular lake at rest behind the dry saddle without numerical leakage', () => {
    const model = HydroModel.create();
    const before = model.serialize();
    expect(model.layout).toMatchObject({ width: 96, height: 64, cellSize: 2, gravity: 3.71 });
    expect(model.snapshot().stats).toMatchObject({ basinVolume: 0, baseDepth: 0 });
    expect(model.snapshot().stats.lakeLevel).toBeCloseTo(6, 12);
    run(model, 30);
    const after = model.serialize();
    let depthError = 0;
    let momentumError = 0;
    for (let index = 0; index < before.depth.length; index++) {
      depthError = Math.max(depthError, Math.abs(after.depth[index] - before.depth[index]));
      momentumError = Math.max(
        momentumError,
        Math.abs(after.momentumX[index]),
        Math.abs(after.momentumZ[index])
      );
    }
    expect(depthError).toBeLessThan(1e-10);
    expect(momentumError).toBeLessThan(1e-9);
    expect(model.snapshot().stats.basinVolume).toBe(0);
    expectConserved(model);
  }, 20000);

  it('drains the finite source through an actual cut, advances a dry front and floods the base', () => {
    const model = HydroModel.create();
    cutOutlet(model);
    const before = model.snapshot().stats;
    expect(before.basinVolume).toBe(0);
    expect(before.excavatedVolume).toBeGreaterThan(0);
    const hostStart = performance.now();
    run(model, 180);
    const hostMs = performance.now() - hostStart;
    const after = model.snapshot().stats;
    expect(after.basinVolume).toBeGreaterThan(1000);
    expect(after.lakeVolume).toBeLessThan(before.lakeVolume * 0.9);
    expect(after.lakeLevel).toBeLessThan(5.8);
    expect(after.baseDepth).toBeGreaterThan(0.1);
    expectConserved(model);
    console.info('Raised-lake host diagnostic (uncalibrated, not a device result)', {
      simulatedSeconds: after.time,
      steps: after.steps,
      hostMs,
      nanosecondsPerCellStep:
        (hostMs * 1e6) / (after.steps * model.layout.width * model.layout.height),
      baseDepth: after.baseDepth,
      lakeLevel: after.lakeLevel,
      basinVolume: after.basinVolume,
      volumeResidual: after.volumeError,
    });
  }, 30000);

  it('slows as the finite source approaches the outlet without replenishment', () => {
    const model = HydroModel.create();
    cutOutlet(model);
    run(model, 900);
    const first = model.snapshot().stats;
    run(model, 900);
    const later = model.snapshot().stats;
    // The cut has a minimum connected sill of 3.8 m at cell (40,32).
    expect(later.lakeLevel).toBeGreaterThan(3.8);
    expect(later.lakeLevel).toBeLessThan(3.95);
    expect(later.basinVolume - first.basinVolume).toBeLessThan(first.basinVolume * 0.3);
    expectConserved(model);
    expect(() => HydroModel.restore(model.serialize())).not.toThrow();
  }, 30000);

  it('preserves the sill-limited finite equilibrium rather than draining it below the opening', () => {
    const fixture = HydroModel.create();
    cutOutlet(fixture);
    const save = fixture.serialize();
    let sourceVolume = 0;
    for (let index = 0; index < save.depth.length; index++) {
      const h = index % save.layout.width < 40 ? Math.max(0, 3.8 - save.bed[index]) : 0;
      save.depth[index] = h;
      sourceVolume += h * 4;
    }
    let lower = 0.5;
    let upper = 3.8;
    for (let iteration = 0; iteration < 60; iteration++) {
      const stage = (lower + upper) / 2;
      let volume = sourceVolume;
      for (let index = 0; index < save.depth.length; index++) {
        if (index % save.layout.width >= 40) volume += Math.max(0, stage - save.bed[index]) * 4;
      }
      if (volume > save.initialVolume) upper = stage;
      else lower = stage;
    }
    const receivingStage = (lower + upper) / 2;
    expect(receivingStage).toBeLessThan(3.8);
    for (let index = 0; index < save.depth.length; index++) {
      if (index % save.layout.width >= 40)
        save.depth[index] = Math.max(0, receivingStage - save.bed[index]);
    }
    const model = HydroModel.restore(save);
    run(model, 30);
    expect(model.snapshot().stats.lakeLevel).toBeCloseTo(3.8, 9);
    const after = model.serialize();
    let maximumDepthChange = 0;
    for (let index = 0; index < save.depth.length; index++) {
      maximumDepthChange = Math.max(
        maximumDepthChange,
        Math.abs(after.depth[index] - save.depth[index])
      );
    }
    expect(maximumDepthChange).toBeLessThan(1e-10);
    expectConserved(model);
  }, 20000);

  it('matches a short-time analytical Ritter dry-bed dam-break profile on a flat confined reach', () => {
    const save = HydroModel.create().serialize();
    const upstreamDepth = 3;
    const channelVolume = 46 * 4 * 4 * upstreamDepth;
    const retainedFraction = (save.initialVolume - channelVolume) / save.initialVolume;
    for (let index = 0; index < save.depth.length; index++) save.depth[index] *= retainedFraction;
    // Four equal rows of flat channel, bounded by the fixture's original high terrain.
    for (let z = 4; z <= 7; z++) {
      for (let x = 2; x < 94; x++) {
        const index = z * save.layout.width + x;
        save.excavatedVolume += save.bed[index] * 4;
        save.bed[index] = 0;
        save.depth[index] = x < 48 ? upstreamDepth : 0;
      }
    }
    const model = HydroModel.restore(save);
    const seconds = 4;
    run(model, seconds);
    const after = model.serialize();
    const wave = Math.sqrt(3.71 * upstreamDepth);
    const damMetres = 47.5 * 2;
    let depthError = 0;
    let depthReference = 0;
    let dischargeError = 0;
    let dischargeReference = 0;
    // Ritter's inviscid solution; short duration limits the configured Manning drag's effect.
    // Compare cell averages, including the fan and wet/dry front, not only a single point.
    for (let x = 32; x <= 72; x++) {
      let expectedDepth = 0;
      let expectedDischarge = 0;
      for (let sample = 0; sample < 32; sample++) {
        const position = x * 2 - 1 + ((sample + 0.5) * 2) / 32;
        const similarity = (position - damMetres) / seconds;
        const h =
          similarity <= -wave
            ? upstreamDepth
            : similarity >= 2 * wave
              ? 0
              : (2 * wave - similarity) ** 2 / (9 * 3.71);
        const velocity =
          similarity <= -wave || similarity >= 2 * wave ? 0 : (2 / 3) * (wave + similarity);
        expectedDepth += h / 32;
        expectedDischarge += (h * velocity) / 32;
      }
      const index = 5 * save.layout.width + x;
      depthError += Math.abs(after.depth[index] - expectedDepth);
      depthReference += expectedDepth;
      dischargeError += Math.abs(after.momentumX[index] - expectedDischarge);
      dischargeReference += expectedDischarge;
    }
    const depthRelativeL1 = depthError / depthReference;
    const dischargeRelativeL1 = dischargeError / dischargeReference;
    expect(depthRelativeL1).toBeLessThan(0.1);
    expect(dischargeRelativeL1).toBeLessThan(0.25);
    expectConserved(model);
    console.info('Short-time Ritter reference diagnostic (2 m grid, Manning n=0.035 retained)', {
      seconds,
      depthRelativeL1,
      dischargeRelativeL1,
      volumeResidual: model.snapshot().stats.volumeError,
    });
  });

  it('can stop at equalized backwater above a deeper outlet instead of forcing the source to empty', () => {
    const model = HydroModel.create();
    cutOutlet(model);
    cutOutlet(model);
    // A deeper outlet must cut the upstream approach too, not just the original saddle.
    model.dig({ x: 32, z: 32, radius: 3, amount: 4 });
    run(model, 900);
    const save = model.serialize();
    let basinWeight = 0;
    let basinStage = 0;
    for (let index = 0; index < save.depth.length; index++) {
      if (index % save.layout.width < 42) continue;
      basinWeight += save.depth[index];
      basinStage += save.depth[index] * (save.bed[index] + save.depth[index]);
    }
    const sourceStage = model.snapshot().stats.lakeLevel;
    expect(sourceStage).toBeGreaterThan(1.8);
    expect(basinStage / basinWeight).toBeCloseTo(sourceStage, 1);
    expectConserved(model);
  }, 30000);

  it('does not drain across a disconnected dry cut', () => {
    const model = HydroModel.create();
    model.dig({ x: 46, z: 32, radius: 2, amount: 3 });
    run(model, 10);
    expect(model.snapshot().stats.basinVolume).toBe(0);
    expect(model.snapshot().stats.baseDepth).toBe(0);
    expectConserved(model);
  }, 20000);

  it('handles four simultaneous wet/dry outflows from one finite parcel conservatively', () => {
    const seed = HydroModel.create().serialize();
    seed.depth.fill(0);
    const center = 32 * seed.layout.width + 70;
    seed.depth[center] = seed.initialVolume / seed.layout.cellSize ** 2;
    const model = HydroModel.restore(seed);
    const advanced = model.advance(1, 1);
    const after = model.serialize();
    expect(advanced).toBeGreaterThan(0);
    expect(advanced).toBeLessThan(1);
    expect(after.depth[center]).toBeLessThan(seed.depth[center]);
    for (const index of [
      center - 1,
      center + 1,
      center - seed.layout.width,
      center + seed.layout.width,
    ]) {
      expect(after.depth[index]).toBeGreaterThan(0);
    }
    run(model, 1);
    expectConserved(model);
  }, 20000);

  it('retains sub-dry-threshold parcels in authority rather than discarding their volume', () => {
    const save = HydroModel.create().serialize();
    const source = 32 * save.layout.width + 22;
    const isolated = 32 * save.layout.width + 70;
    save.depth[source] -= 1e-12;
    save.depth[isolated] = 1e-12;
    const model = HydroModel.restore(save);
    run(model, 1);
    expect(model.serialize().depth[isolated]).toBe(1e-12);
    expectConserved(model);
    const tiny = model.serialize();
    tiny.depth[isolated] = 1e-280;
    const subnormalPressure = HydroModel.restore(tiny);
    run(subnormalPressure, 0.1);
    expect(subnormalPressure.serialize().depth[isolated]).toBe(1e-280);
  });

  it('lowers wet bed with identical water and momentum, tracks excavation and protects the rim', () => {
    const model = HydroModel.create();
    const before = model.serialize();
    expect(model.dig({ x: 22, z: 32, radius: 1, amount: 1 })).toBe(5);
    const after = model.serialize();
    expect(after.depth).toEqual(before.depth);
    expect(after.momentumX).toEqual(before.momentumX);
    expect(after.momentumZ).toEqual(before.momentumZ);
    expect(after.excavatedVolume).toBe(20);
    expect(model.snapshot().stats.volume).toBe(model.snapshot().stats.initialVolume);
    model.dig({ x: 2, z: 2, radius: 12, amount: 4 });
    expect(model.serialize().bed[0]).toBe(before.bed[0]);
    for (let count = 0; count < 4; count++) model.dig({ x: 22, z: 32, radius: 0.1, amount: 4 });
    expect(model.serialize().bed[32 * 96 + 22]).toBe(-8);
    expect(model.dig({ x: 22, z: 32, radius: 0.1, amount: 4 })).toBe(0);
    expect(() => HydroModel.restore(model.serialize())).not.toThrow();
    expectConserved(model);
  });

  it('rejects invalid excavation without mutating the state', () => {
    const model = HydroModel.create();
    const before = model.serialize();
    for (const dig of [
      { x: NaN, z: 32, radius: 2, amount: 1 },
      { x: 22, z: Infinity, radius: 2, amount: 1 },
      { x: 1, z: 32, radius: 2, amount: 1 },
      { x: 22, z: 32, radius: 0, amount: 1 },
      { x: 22, z: 32, radius: 13, amount: 1 },
      { x: 22, z: 32, radius: 2, amount: -1 },
      { x: 22, z: 32, radius: 2, amount: 5 },
    ])
      expect(() => model.dig(dig)).toThrow();
    expect(model.serialize()).toEqual(before);
  });

  it('serializes exact momenta and resumes the same continuation after JSON reload', () => {
    const original = HydroModel.create();
    cutOutlet(original);
    run(original, 12);
    const restored = HydroModel.restore(JSON.parse(JSON.stringify(original.serialize())));
    expect(restored.serialize()).toEqual(original.serialize());
    run(original, 15);
    run(restored, 15);
    expect(restored.serialize()).toEqual(original.serialize());
    expectConserved(restored);
  }, 20000);

  it('rejects unsupported, malformed, nonfinite and ledger-inconsistent saves', () => {
    const fresh = () => HydroModel.create().serialize();
    expect(() => HydroModel.restore(null)).toThrow();
    expect(() => HydroModel.restore({})).toThrow();
    const mutate: ((save: ReturnType<HydroModel['serialize']>) => void)[] = [
      (save) => {
        Reflect.set(save, 'version', 2);
      },
      (save) => {
        save.layout.cellSize = 1;
      },
      (save) => {
        save.layout.guide[0].x++;
      },
      (save) => {
        save.depth.pop();
      },
      (save) => {
        delete save.depth[50];
      },
      (save) => {
        save.depth[0] = NaN;
      },
      (save) => {
        save.depth[0] = -0.01;
      },
      (save) => {
        save.depth[0] = 1;
      },
      (save) => {
        save.momentumX[0] = 1;
      },
      (save) => {
        save.momentumZ[32 * 96 + 22] = Infinity;
      },
      (save) => {
        save.momentumZ[32 * 96 + 22] = 1e300;
      },
      (save) => {
        save.bed[32 * 96 + 22] -= 1;
      },
      (save) => {
        save.bed[0] -= 1;
      },
      (save) => {
        save.initialVolume++;
      },
      (save) => {
        save.excavatedVolume++;
      },
      (save) => {
        save.time = Infinity;
      },
      (save) => {
        save.steps = -1;
      },
    ];
    for (const change of mutate) {
      const save = fresh();
      change(save);
      expect(() => HydroModel.restore(save)).toThrow();
    }
  });

  it('bounds work with CFL substeps and returns only actual simulated time', () => {
    const model = HydroModel.create();
    expect(model.advance(1, 0)).toBe(0);
    expect(model.snapshot().stats.time).toBe(0);
    const advanced = model.advance(10, 1);
    expect(advanced).toBeGreaterThan(0);
    expect(advanced).toBeLessThan(0.1);
    expect(model.snapshot().stats).toMatchObject({ time: advanced, steps: 1 });
    const before = model.serialize();
    expect(model.advance(0)).toBe(0);
    expect(model.serialize()).toEqual(before);
    for (const [seconds, steps] of [
      [-1, 10],
      [Infinity, 10],
      [NaN, 10],
      [1, -1],
      [1, 1.5],
      [1, 4097],
    ]) {
      expect(() => model.advance(seconds, steps)).toThrow();
    }
    expect(model.serialize()).toEqual(before);
  });

  it('returns independent render snapshots and layout copies', () => {
    const model = HydroModel.create();
    const before = model.serialize();
    const snapshot = model.snapshot();
    snapshot.bed.fill(-100);
    snapshot.depth.fill(0);
    snapshot.flowX.fill(1);
    snapshot.layout.base.floor = -100;
    model.layout.guide[0].x = 0;
    expect(model.serialize()).toEqual(before);
  });
});
