import { expect, it } from 'vitest';
import { factoryStreams } from '@/models/machines/FactoryStreams';
import { starterLine } from '@/models/machines/FactoryStarters';
import {
  beltPath,
  defaultPose,
  factoryBayCount,
  placementError,
} from '@/models/building/FactoryLayout';
import { emptyBays, validBays } from '@/models/machines/FactoryBays';

it('organizes the wire value stream from refining through pressing, including immediate feeds', () => {
  const line = starterLine('wire');
  const wire = factoryStreams(line.bays, line.belts).find((s) => s.item === 'wire');
  expect(wire?.steps).toEqual([0, 3]);
  expect(wire?.routes).toEqual(line.belts);
});

it('keeps a split producer in both product streams and visits cycles only once', () => {
  const line = starterLine('both');
  const streams = factoryStreams(line.bays, line.belts);
  expect(streams.find((s) => s.item === 'wire')?.steps).toEqual([0, 3]);
  expect(streams.find((s) => s.item === 'silicon_wafer')?.steps).toEqual([0, 4]);
  line.belts.push({ from: 3, to: 0, item: 'wire' });
  expect(
    factoryStreams(line.bays, line.belts).every((s) => new Set(s.steps).size === s.steps.length)
  ).toBe(true);
});

it('extends the saved floor with nonoverlapping rows and validates all supported module counts', () => {
  for (let modules = 2; modules <= 8; modules++) {
    const bays = emptyBays(modules);
    for (let i = 8; i < bays.length; i++) {
      expect(placementError(bays, i, defaultPose(i), modules)).toBe('');
      bays[i] = { kind: 'press', batches: 0, progress: 0, pose: defaultPose(i) };
    }
    expect(bays.length).toBe(factoryBayCount(modules));
    expect(validBays(bays, 20, modules)).toBe(true);
  }
  expect(validBays(emptyBays(), 20, null as any)).toBe(false);
  expect(validBays(emptyBays(), 20, 1.5)).toBe(false);
  expect(validBays(emptyBays(9), 20, 9)).toBe(false);
  const path = beltPath(8, 0, emptyBays(2));
  expect(path.some((p) => p.z === -4.9)).toBe(true);
});
