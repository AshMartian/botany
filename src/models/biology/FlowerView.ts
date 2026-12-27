import type { TransformNode } from '@babylonjs/core';
import type { Habitat } from './Biosphere';
import { flowerBeds, type FlowerPlot } from './FlowerGenes';
import { buildSpecimen } from './Specimen';

interface Instance {
  node: TransformNode;
  key: string;
  stage: number;
  far: boolean;
  frame: number;
}
// Persistent plot IDs prevent a cleared plant from shifting or rebuilding
// its neighbours. Keep two distance bands so moving past a seam does not
// repeatedly tessellate an entire grove.
export function flowerView(root: TransformNode, glass = false) {
  const visible = new Map<number, Instance>();
  let frame = 0;
  function draw(id: number, plot: FlowerPlot, x: number, z: number, d2: number) {
    const old = visible.get(id);
    if (d2 > (old ? 32 : 26) ** 2) return;
    const far = id > 0 && d2 > (old?.far ? 10 : 14) ** 2;
    const steps = far ? 4 : 12;
    const stage = Math.floor(plot.growth * steps);
    if (old && old.key === plot.genes.key && old.stage === stage && old.far === far) {
      old.frame = frame;
      return;
    }
    old?.node.dispose();
    const node = buildSpecimen(root, plot.genes, stage / steps, far);
    node.position.set(x, glass ? 0.135 : 0.11, z);
    visible.set(id, { node, key: plot.genes.key, stage, far, frame });
  }
  return (bed: Habitat | undefined, distanceSquared: number) => {
    frame++;
    if (bed && bed.health !== 0 && distanceSquared <= 32 ** 2) {
      if (bed.flowers)
        for (let i = 0; i < bed.flowers.length; i++) {
          const { x, z } = flowerBeds[i];
          draw(-1 - i, bed.flowers[i], x, z, distanceSquared);
        }
      if (bed.plants) for (const p of bed.plants) draw(p.id, p, p.x, p.z, distanceSquared);
    }
    for (const [id, instance] of visible) {
      if (instance.frame === frame) continue;
      instance.node.dispose();
      visible.delete(id);
    }
  };
}
