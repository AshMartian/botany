import { physicalBore } from '@/services/BorerCut';
import { ExcavationPending } from '@/services/ExcavationJobs';
import type { ExcavationService } from '@/services/ExcavationService';
import { newExcavation } from '@/models/terrain/ExcavationState';
import { describe, expect, it, vi } from 'vitest';
import {
  BORE_HOLD,
  BORE_LIMIT,
  BORE_STEP,
  BoreTerrainUnavailable,
  advanceBorer,
  boreLoad,
  newBorer,
  validBorer,
  veinAim,
  type BoreCut,
} from '@/models/machines/Borer';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import {
  bankOre,
  discoverOre,
  newOreState,
  ORE_CAPACITY,
  ORE_VOLUME_PER_UNIT,
} from '@/models/terrain/UndergroundOre';

function mine() {
  const area = newProduction();
  const id = 'ore-v1:raster:0:1';
  area.ore = discoverOre(newOreState(), [
    {
      id,
      itemId: 'iron_ore',
      center: { x: 12, y: 0, z: 36 },
      radius: 3.8,
      capacity: ORE_CAPACITY,
      spent: 0,
      surfaceY: 8,
    },
  ]);
  const rig = newBorer({ x: 12, y: 5, z: 6 }, 0, id);
  unitFor(area, 'dock').borer = rig;
  const cut = vi.fn<BoreCut>(() => []);
  const drive = (pitch = 0, heading = 0, power = 1, throttle: 1 | 0 | -1 = 1) =>
    advanceBorer(area, 'dock', rig, power, { pitch, heading, throttle }, cut);
  return { area, rig, drive, cut, vein: area.ore.deposits[id] };
}

describe('TBM-1 cutting and guidance', () => {
  it('moves along the pitched heading only after a powered cut succeeds, then retraces each bend', () => {
    const { rig, drive, cut } = mine();
    expect(drive(-30, 355, 0)).toBe(false);
    expect(drive(-30, 355, 0.4)).toBe(false);
    expect(cut).not.toHaveBeenCalled();
    expect(drive(-30, 355, 0.6)).toBe(true);
    const low = rig.trail[1];
    expect(low.y).toBeCloseTo(5 - BORE_STEP / 2);
    expect(low.x).toBeLessThan(12);
    expect(drive(30, 70)).toBe(true);
    expect(rig.pitch).toBeCloseTo(-20);
    expect(rig.heading).toBeCloseTo(9);
    for (let i = 0; i < 4; i++) drive(30, 9);
    expect(rig.trail[6].y).toBeGreaterThan(rig.trail[5].y);
    const tip = rig.trail[6];
    cut.mockImplementationOnce(() => {
      throw Error('Protected structure');
    });
    expect(drive()).toBe(false);
    expect(rig.trail.at(-1)).toBe(tip);
    expect(rig.status).toContain('Protected');
    for (let i = 0; i < 5; i++) expect(drive(0, 0, 1, -1)).toBe(true);
    expect(rig.trail.at(-1)).toBe(low);
    expect(rig.pitch).toBeCloseTo(-30);
    expect(drive(0, 0, 1, -1)).toBe(true);
    expect(drive(0, 0, 1, -1)).toBe(false);
    expect(cut).toHaveBeenCalledTimes(7);
    expect(rig.driven).toBe(6);
    expect(validBorer(rig)).toBe(true);
  });
  it('waits for streamed terrain, follows the surveyed center and banks excess ore without duplication', () => {
    const { rig, area, drive, cut, vein } = mine();
    for (let i = 0; i < 3; i++) drive(-5);
    rig.auto = true;
    const run = () => advanceBorer(area, 'dock', rig, 1, undefined, cut);
    cut.mockImplementationOnce(() => {
      throw new BoreTerrainUnavailable('Move closer');
    });
    expect(run()).toBe(false);
    expect(rig.auto).toBe(true);
    expect(rig.trail).toHaveLength(4);
    cut.mockImplementation((_from, to) => {
      if (veinAim(to, vein).distance > 3.8) return [];
      if (!area.ore) throw Error('Ore state missing');
      bankOre(area.ore, vein.id, ORE_CAPACITY * ORE_VOLUME_PER_UNIT);
      return [vein.id];
    });
    for (let i = 0; i < 24; i++) run();
    expect(boreLoad(rig)).toBe(BORE_HOLD);
    expect(rig.driven).toBe(3);
    expect(rig.strokes).toBeGreaterThan(3);
    expect(veinAim(rig.trail[rig.trail.length - 1], vein).distance).toBeLessThan(3.8);
    const n = rig.strokes;
    for (let i = 0; i < 3; i++) {
      rig.delivered += boreLoad(rig);
      rig.stock = {};
      expect(run()).toBe(false);
      expect(validBorer(rig)).toBe(true);
    }
    expect(rig.strokes).toBe(n);
    expect(rig.auto).toBe(false);
    expect(vein.spent).toBe(ORE_CAPACITY);
    expect(rig.extracted).toBe(ORE_CAPACITY);
    expect(area.ore?.loose[vein.id]).toBe(0);
    expect(rig.pending).toEqual([]);
    expect(restoreProduction(JSON.parse(JSON.stringify(area))).units.dock.borer).toEqual(rig);
    rig.trail[2].y -= 1;
    expect(() => restoreProduction(area)).toThrow(/TBM-1/);
  });
  it('respects cable and self-intersection limits without moving into the blocked segment', () => {
    const straight = mine();
    for (let i = 0; i < BORE_LIMIT; i++) expect(straight.drive()).toBe(true);
    expect(straight.drive()).toBe(false);
    expect(straight.rig.status).toContain('cable');
    expect(straight.cut).toHaveBeenCalledTimes(BORE_LIMIT);
    const turn = mine();
    for (let i = 0; i < 30; i++) if (!turn.drive(0, i * 14)) break;
    expect(turn.rig.status).toContain('own tunnel');
    expect(validBorer(turn.rig)).toBe(true);
  });
  it('suspends the saved surface work order even without a terrain adapter', () => {
    const { area, rig } = mine();
    const site = { id: 'dock', blueprintId: 'excavator_01', position: rig.trail[0] };
    const excavate = vi.fn();
    const bore = vi.fn(() => false);
    for (let i = 0; i < 60; i++)
      advanceProduction(
        area,
        [site],
        () => 1,
        {},
        i % 2
          ? undefined
          : {
              engineOrigin: { x: 0, z: 0 },
              ground: { sample: () => 5, obstacles: [] },
              excavate,
              bore,
            }
      );
    expect(bore).toHaveBeenCalledTimes(30);
    expect(excavate).not.toHaveBeenCalled();
    expect(area.units.dock.stock).toEqual({});
    expect(area.units.dock.progress).toBe(0);
    rig.stock.iron_ore = 1;
    expect(validBorer(rig)).toBe(false);
  });
});

it('protects an open quarry and offers a nearby clear compass bearing without committing a launch', async () => {
  const { launchPoint } = await import('@/services/BorerCut');
  const { atlasBearing } = await import('@/models/machines/Borer');
  const { newExcavation } = await import('@/models/terrain/ExcavationState');
  const { area } = mine(),
    origin = { x: 0, y: 0, z: 0 };
  area.excavation = newExcavation();
  area.excavation.patches.face = {
    key: 'face',
    chunkX: 0,
    chunkZ: 0,
    gridX: 0,
    gridZ: 0,
    resolution: 1,
    origin,
    width: 12,
    depth: 12,
    nx: 1,
    nz: 1,
    heights: [0, 0, 0, 0],
    cuts: [{ id: 'bench', center: { x: 0, y: 0, z: 6 }, radius: 0.9 }],
  };
  const test = (yaw: number) => launchPoint(origin, yaw, area, { supports: () => [] }, () => 0);
  expect(() => test(0)).toThrow(/Open cut at entrance .*150°.*Kit retained/);
  expect(test(atlasBearing(150)).x).toBeCloseTo(3);
  expect(area.excavation.patches.face.cuts).toHaveLength(1);
});

it('waits for an actual pending terrain job without stopping automatic TBM guidance or paying an uncommitted stroke', () => {
  const { area, rig } = mine();
  rig.auto = true;
  const previous = window.terrainManager;
  window.terrainManager = {
    sampleHeightAtEngine: () => ({ y: 8 }),
  } as unknown as typeof window.terrainManager;
  const savedOre = JSON.stringify(area.ore),
    savedTrail = JSON.stringify(rig.trail);
  const cut = vi
    .fn()
    .mockImplementationOnce(() => {
      throw new ExcavationPending();
    })
    .mockImplementationOnce(() => ({ state: newExcavation(), removedVolume: 0 }));
  const adapter = physicalBore({ supports: () => [], cut } as unknown as ExcavationService, area);
  try {
    expect(advanceBorer(area, 'dock', rig, 1, undefined, adapter)).toBe(false);
    expect(rig.auto).toBe(true);
    expect(rig.strokes).toBe(0);
    expect(JSON.stringify(rig.trail)).toBe(savedTrail);
    expect(JSON.stringify(area.ore)).toBe(savedOre);
    expect(area.excavation).toBeUndefined();
    expect(advanceBorer(area, 'dock', rig, 1, undefined, adapter)).toBe(true);
    expect(cut.mock.calls[0][4]).toBe(cut.mock.calls[1][4]);
    expect(rig.strokes).toBe(1);
    expect(rig.trail).toHaveLength(2);
    expect(rig.auto).toBe(true);
    expect(JSON.stringify(area.ore)).toBe(savedOre);
  } finally {
    window.terrainManager = previous;
  }
});
