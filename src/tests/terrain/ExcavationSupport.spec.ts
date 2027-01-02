import { registerPoint, geologyPoint } from '@/models/terrain/GeologyRegistration';
import { expect, it } from 'vitest';
import { newExcavation } from '@/models/terrain/ExcavationState';
import {
  gradedSector,
  isExcavatedSector,
  intersectsExcavationSupport,
  excavatedSectorGuard,
} from '@/models/terrain/ExcavationSupport';
import type { SavedVolumePatch } from '@/models/terrain/ExcavationState';
const column = { x: 100, z: 200, radius: 2, top: 10, bottom: -30 };
function savedCut(x: number, y: number, z: number, radius = 1) {
  const state = newExcavation();
  state.patches['sector'] = {
    cuts: [{ id: 'cut', center: { x, y, z }, radius }],
  } as SavedVolumePatch;
  return state;
}
it('blocks removed ground inside or beside a support column, including travel-world coordinates', () => {
  expect(intersectsExcavationSupport(savedCut(100, 0, 200), [column])).toBe(true);
  expect(intersectsExcavationSupport(savedCut(102.8, 0, 200), [column])).toBe(true);
  expect(intersectsExcavationSupport(savedCut(103.1, 0, 200), [column])).toBe(false);
  expect(intersectsExcavationSupport(savedCut(0, 0, 0), [column])).toBe(false);
});
it('respects finite vertical support depth and the spherical corner distance', () => {
  expect(intersectsExcavationSupport(savedCut(100, -31.1, 200), [column])).toBe(false);
  expect(intersectsExcavationSupport(savedCut(100, 11.1, 200), [column])).toBe(false);
  expect(intersectsExcavationSupport(savedCut(102.8, 10.8, 200), [column])).toBe(false);
  expect(intersectsExcavationSupport(savedCut(102.6, 10.6, 200), [column])).toBe(true);
});
it('allows untouched ground and mounted-callers with no columns, while declining uncertain protected cavities', () => {
  expect(intersectsExcavationSupport(undefined, [column])).toBe(false);
  expect(intersectsExcavationSupport(newExcavation(), [column])).toBe(false);
  expect(intersectsExcavationSupport(savedCut(100, 0, 200), [])).toBe(false);
  const state = savedCut(100, 0, 200);
  state.patches.sector.cuts[0].protectedColumns = [column];
  expect(intersectsExcavationSupport(state, [column])).toBe(true);
});

it('protects replaced-sector bounds and metre-wide border guards independently of cut depth', () => {
  const state = savedCut(103, -20, 203);
  state.patches.sector.origin = { x: 100, y: -32, z: 200 };
  state.patches.sector.width = 8;
  state.patches.sector.depth = 6;
  expect(isExcavatedSector(state, 100, 200)).toBe(true);
  expect(isExcavatedSector(state, 108, 206)).toBe(true);
  expect(isExcavatedSector(state, 109, 203)).toBe(false);
  expect(isExcavatedSector(state, 109, 203, 1)).toBe(true);
  expect(isExcavatedSector(state, 108.8, 206.8, 1)).toBe(false);
  expect(isExcavatedSector(state, 108.8, 206.8, 1.2)).toBe(true);
  expect(isExcavatedSector(undefined, 100, 200, 50)).toBe(false);
});

it('prepares exact nearby guards once for all native-brush vertices, including fractional seam margins', () => {
  const state=savedCut(103,-20,203), p=state.patches.sector;
  p.origin={x:100.25,y:-32,z:200.125};p.width=8;p.depth=6;
  for (let n=1;n<=64;n++) state.patches['far'+n]={...p,key:'far'+n,
    origin:{...p.origin,x:p.origin.x+n*32}};
  const points=Array.from({length:100},(_,i) => ({x:108+(i%10)*0.1,z:203+Math.floor(i/10)*0.1}));
  const reference=points.map(q => isExcavatedSector(state,q.x,q.z,1.2));
  let reads=0;
  const x=p.origin.x;
  Object.defineProperty(p.origin,'x',{get:()=>{reads++;return x;},configurable:true});
  const guard=excavatedSectorGuard(state,'raster',{x:108.5,z:203.5,radius:3});
  reads=0;
  expect(points.map(q=>guard(q.x,q.z,1.2))).toEqual(reference);
  expect(reads).toBe(0);
});

it('transports the full axis of a registered raster tunnel when checking cap supports', () => {
  const p = { x: 4608, y: -5, z: 40 },
    state = savedCut(p.x, p.y, p.z);
  const patch = state.patches.sector;
  patch.frame = 'raster';
  patch.registration = registerPoint('rotated', p, 'raster', 0);
  patch.cuts[0].axis = { x: 5, y: 0, z: 0 };
  patch.cuts[0].radius = 0.3;
  const c = geologyPoint(p, patch, 'north');
  expect(
    intersectsExcavationSupport(
      state,
      [{ x: c.x, z: c.z - 4, radius: 0.2, top: 0, bottom: -10 }],
      'north'
    )
  ).toBe(true);
  expect(
    intersectsExcavationSupport(
      state,
      [{ x: c.x + 4, z: c.z, radius: 0.2, top: 0, bottom: -10 }],
      'north'
    )
  ).toBe(false);
});

it('lets construction grade the uncut portion of one grid and keeps the opening and seam fixed', () => {
  const state = savedCut(106, 0, 204);
  const patch = state.patches.sector;
  Object.assign(patch, {
    origin: { x: 100, y: -32, z: 200 },
    width: 8,
    depth: 8,
    resolution: 128,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
  });
  expect(isExcavatedSector(state, 101, 204, 1, 'raster', true)).toBe(false);
  expect(isExcavatedSector(state, 106, 204, 1, 'raster', true)).toBe(true);
  expect(isExcavatedSector(state, 101, 204, 1)).toBe(true);
  const live = gradedSector(patch, Array(81).fill(1));
  expect(live.heights[9 * 4 + 1]).toBe(1);
  expect(live.heights[9 * 4 + 6]).toBe(0);
  expect(live.heights[9 * 4 + 8]).toBe(0);
  expect(patch.heights[9 * 4 + 1]).toBe(0);
  expect(live.cuts).toEqual(patch.cuts);
});
