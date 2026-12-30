import { expect, it } from 'vitest';
import { surfaceResourceNodes } from '@/models/terrain/SurfaceResources';

it('retains raster resource addresses and gives both cap grids distinct stable identities', () => {
  const ids = new Set<string>();
  let count = 0;
  for (const address of ['0_0', 'cap-aeqd-v1:north:0_0', 'cap-aeqd-v1:south:0_0']) {
    const first = surfaceResourceNodes(0, 0, 128, undefined, address);
    expect(surfaceResourceNodes(0, 0, 128, undefined, address)).toEqual(first);
    if (address === '0_0') expect(first).toEqual(surfaceResourceNodes(0, 0, 128));
    for (const node of first) {
      expect(ids.has(node.nodeId)).toBe(false);
      expect(node.nodeId).toContain(`_${address}_`);
      ids.add(node.nodeId); count++;
    }
  }
  expect(count).toBeGreaterThan(0);
});
