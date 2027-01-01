import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { snapLevel } from '@/models/building/BuildHeight';
import { pipeAnchors, pipeCurve } from '@/models/building/PipeHeight';
import { quoteLine, validLine, type SiteLine } from '@/models/building/SitePlan';
import { junctionQuote, tapPoint } from '@/models/building/UtilityJunction';
import { runs } from '@/models/building/RunPath';
beforeEach(() => setActivePinia(createPinia()));
it('matches finished floors, retains their absolute level across slopes, and resumes terrain following', () => {
  const h = useBuildHeightStore();
  h.enabled = true;
  h.resolve(10, 0.072);
  h.references = [{ id: 'pad', label: 'Pad', point: { x: 0, y: 10, z: 0 }, floor: 0.32 }];
  h.match('pad');
  expect(h.resolve(10, 0.072)).toBe(10.248);
  expect(h.resolve(11, 0.15)).toBe(10.17);
  h.groundLevel();
  expect(h.resolve(11, 0.15)).toBe(11);
  h.setBase(100, false);
  expect(h.target).toBe(15);
  h.resolve(11, 0.15, true);
  h.setBase(12);
  expect(h.target).toBe(11);
  h.reset();
  expect(h.quoting).toBe(false);
});
it('snaps only reachable levels and keeps explicit taps independent of snapping', () => {
  const h = useBuildHeightStore();
  h.enabled = true;
  h.resolve(0, 0.1);
  h.references = [
    { id: 'pad', label: 'Pad', point: { x: 0, y: 1, z: 0 }, floor: 0.3 },
    { id: 'far', label: 'Too high', point: { x: 0, y: 4.1, z: 0 }, floor: 0.1 },
  ];
  h.setBase(1.1);
  expect(h.target).toBe(1.2);
  expect(h.reference).toBe('pad');
  h.setBase(1.3, false);
  expect(h.target).toBe(1.3);
  expect(h.reference).toBe('');
  h.setBase(4);
  expect(h.target).toBe(4);
  expect(snapLevel(9, h.references)).toBeUndefined();
});
const site = (id: string, x: number) => ({
  id,
  blueprintId: 'pipe_joint_01',
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'height-test',
});
const pipe: SiteLine = {
  id: 'pipe',
  kind: 'pipe',
  from: 'a',
  to: 'b',
  bends: [{ x: 5, z: 0, y: 3 }],
  item: 'oxygen',
  reserve: 0,
  fast: false,
  paused: false,
  progress: 0,
  sections: 2,
};
it('quotes raised pipe geometry in 3D, rejects buried/unloaded bends and retains height in saved line validation', () => {
  const sites = [site('a', 0), site('b', 10)];
  const flat = quoteLine({ ...pipe, bends: [{ x: 5, z: 0 }] }, sites, [], '', { ground: () => 0 });
  const raised = quoteLine(pipe, sites, [], '', { ground: () => 0 });
  expect(flat.issue).toBe('');
  expect(raised.issue).toBe('');
  expect(raised.length).toBeGreaterThan(flat.length);
  expect(
    quoteLine({ ...pipe, bends: [{ x: 5, z: 0, y: 8 }] }, sites, [], '', { ground: () => 0 })
      .sections
  ).toBeGreaterThan(flat.sections);
  expect(validLine(pipe, ['oxygen'])).toBe(true);
  expect(validLine({ ...pipe, kind: 'wire' }, ['oxygen'])).toBe(false);
  expect(
    quoteLine({ ...pipe, bends: [{ x: 5, z: 0, y: -1 }] }, sites, [], '', { ground: () => 0 }).issue
  ).toContain('ground');
  expect(quoteLine(pipe, sites, [], '', { ground: () => undefined }).issue).toContain('loading');
  expect(
    quoteLine(pipe, sites, [], '', { ground: (x) => (x > 2 && x < 3 ? 5 : 0) }).issue
  ).toContain('ground');
  const anchors = pipeAnchors(pipe, sites[0].position, sites[1].position, () => 0);
  expect(anchors[1].y).toBe(3 + runs.pipe.rise);
  expect(pipeCurve(anchors).every((p) => Number.isFinite(p.y))).toBe(true);
});
it('keeps the vertical survey when projecting taps and refuses a ground splice through an elevated pipe', () => {
  const sites = [site('a', 0), site('b', 10)];
  expect((tapPoint(pipe, sites, { x: 5, z: 0 })?.point as { y?: number }).y).toBeCloseTo(
    3 + runs.pipe.rise
  );
  expect(junctionQuote(pipe, site('hub', 5), [...sites, site('hub', 5)], [pipe])).toBeUndefined();
});
