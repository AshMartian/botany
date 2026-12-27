import type { TransformNode } from '@babylonjs/core';
import type { Habitat } from './Biosphere';
import { flowerBeds, type FlowerPlot } from './FlowerGenes';
import type { GroundPlan } from './GroundPlan';
import { groveCrowns, growingRoom, groveObstacles, type GrowingRoom } from './PlantSpace';
import { buildSpecimen } from './Specimen';

interface Instance {
  node: TransformNode;
  key: string;
  stage: number;
  far: boolean;
  frame: number;
  space: string;
}
const noPaths: number[] = [];
// Persistent IDs keep a new sprout from shifting its neighbours. Recompute
// the light and clearance planes on a layout change, not every render frame.
export function flowerView(
  root: TransformNode,
  glass = false,
  readPlan?: (bed: Habitat) => GroundPlan
) {
  const visible = new Map<number, Instance>();
  const rooms = new Map<number, { room: GrowingRoom; key: string }>();
  let frame = 0,
    nextScan = 0;
  let lastPaths: readonly number[] | undefined;
  function layout(bed: Habitat, paths: readonly number[]) {
    const plan = readPlan?.(bed);
    const fixed = plan ? groveObstacles(plan) : [];
    const entries = groveCrowns(bed);
    const neighbours = [...entries.values()];
    const aisles = plan ? [0, ...paths] : [...paths];
    // Reserve the route to a sister dome even while its arch is forming.
    for (const opening of plan?.passages ?? [])
      if (!aisles.some((a) => Math.cos(a - opening.angle) > 0.999)) aisles.push(opening.angle);
    rooms.clear();
    for (const [id, plant] of entries) {
      const room = growingRoom(plant, neighbours, fixed, plan?.radius, aisles);
      // Only refresh an existing mesh if one of its own boundaries changed.
      const key = JSON.stringify([plant.x, plant.z, room.planes]);
      rooms.set(id, { room, key });
    }
  }
  function draw(id: number, plot: FlowerPlot, x: number, z: number, d2: number) {
    const old = visible.get(id);
    if (d2 > (old ? 32 : 26) ** 2) return;
    const far = id > 0 && d2 > (old?.far ? 10 : 14) ** 2;
    const steps = far ? 4 : 12;
    const stage = Math.floor(plot.growth * steps);
    const entry = rooms.get(id);
    const space = entry?.key ?? '';
    if (
      old &&
      old.key === plot.genes.key &&
      old.stage === stage &&
      old.far === far &&
      old.space === space
    ) {
      old.frame = frame;
      return;
    }
    old?.node.dispose();
    const node = buildSpecimen(root, plot.genes, stage / steps, far, entry?.room);
    node.position.set(x, glass ? 0.135 : 0.11, z);
    visible.set(id, { node, key: plot.genes.key, stage, far, frame, space });
  }
  return (
    bed: Habitat | undefined,
    distanceSquared: number,
    paths: readonly number[] = noPaths,
    clock = 0
  ) => {
    frame++;
    if (bed && bed.health !== 0 && distanceSquared <= (visible.size ? 32 : 26) ** 2) {
      const count = (bed.flowers?.length ?? 0) + (bed.plants?.length ?? 0);
      if (
        count &&
        (clock >= nextScan ||
          lastPaths !== paths ||
          visible.size !== count ||
          bed.flowers?.some((p, i) => visible.get(-1 - i)?.key !== p.genes.key) ||
          bed.plants?.some((p) => visible.get(p.id)?.key !== p.genes.key))
      ) {
        nextScan = clock + 1;
        lastPaths = paths;
        layout(bed, paths);
      }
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
    if (!visible.size) rooms.clear();
  };
}
