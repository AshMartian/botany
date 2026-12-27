import type { TransformNode } from '@babylonjs/core';
import type { Habitat } from './Biosphere';
import { flowerBeds } from './FlowerGenes';
import { buildSpecimen } from './Specimen';

// A dome can carry three full specimens. Only build them in the walking
// neighbourhood. Hysteresis avoids reallocating as the camera orbits a seam.
export function flowerView(root: TransformNode) {
  const slots = flowerBeds.map(() => ({
    node: undefined as TransformNode | undefined,
    key: '',
    stage: -1,
  }));
  return (bed: Habitat | undefined, distanceSquared: number) => {
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const plot = bed?.flowers?.[i];
      if (!plot || bed?.health === 0 || distanceSquared > (slot.node ? 32 : 26) ** 2) {
        slot.node?.dispose();
        slot.node = undefined;
        continue;
      }
      const stage = Math.floor(plot.growth * 12);
      if (slot.node && slot.key === plot.genes.key && slot.stage === stage) continue;
      slot.node?.dispose();
      slot.node = buildSpecimen(root, plot.genes, stage / 12);
      slot.node.position.set(flowerBeds[i].x, 0.11, flowerBeds[i].z);
      slot.key = plot.genes.key;
      slot.stage = stage;
    }
  };
}
