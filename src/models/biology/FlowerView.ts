import type { TransformNode } from '@babylonjs/core';
import type { Habitat } from './Biosphere';
import { climbingPath, hostTrees, type Host, type Runner } from './ClimbingVines';
import { flowerBeds, kindOf, type FlowerPlot } from './FlowerGenes';
import type { GroundPlan } from './GroundPlan';
import { groveCrowns, growingRoom, groveObstacles, type GrowingRoom } from './PlantSpace';
import { buildSpecimen } from './Specimen';
import { applyCondition, fruitStage } from './PlantCondition';

interface Instance {
  node: TransformNode;
  key: string;
  stage: number;
  fruit: number;
  dead: boolean;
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
  let plan: GroundPlan | undefined;
  let supportKey = '';
  let dirty = true;
  const routes = new Map<number, Runner>();
  let lastPaths: readonly number[] | undefined;
  function layout(bed: Habitat, paths: readonly number[]) {
    plan = readPlan?.(bed);
    const key = JSON.stringify([
      plan?.fixtures,
      plan?.passages,
      plan?.radius,
      paths,
      bed.plants?.map((p) => [p.id, p.x, p.z, p.genes.key]),
      bed.flowers?.map((p) => p.genes.key),
    ]);
    if (key !== supportKey) dirty = true;
    supportKey = key;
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
    const runner = routes.get(id);
    const steps = runner ? (far ? 14 : 72) : far ? 4 : 12;
    const stage = Math.floor(plot.growth * steps);
    const fruit = fruitStage(plot);
    const dead = plot.health === 0;
    const entry = rooms.get(id);
    const space = (entry?.key ?? '') + '/' + (runner?.key ?? '');
    if (
      old &&
      old.key === plot.genes.key &&
      old.stage === stage &&
      old.fruit === fruit &&
      old.far === far &&
      old.space === space
    ) {
      if (old.dead !== dead && hostTrees.has(old.node)) dirty = true;
      old.dead = dead;
      applyCondition(old.node, plot);
      old.frame = frame;
      return;
    }
    if ((old && hostTrees.has(old.node)) || kindOf(plot.genes) === 'tree') dirty = true;
    old?.node.dispose();
    const node = buildSpecimen(root, plot.genes, stage / steps, far, entry?.room, runner, fruit);
    applyCondition(node, plot);
    node.position.set(x, glass ? 0.135 : 0.11, z);
    visible.set(id, { node, key: plot.genes.key, stage, fruit, dead, far, frame, space });
  }
  let canopyScale = -1;
  function supports(mature: boolean, scaleY: number) {
    const hosts: Host[] = [];
    if (mature && scaleY > 0)
      hostTrees
        .get(root)
        ?.forEach((axis, i) =>
          hosts.push({ axis, base: { x: 0, z: 0 }, scaleY, key: 'native/' + i + '/' + scaleY })
        );
    for (const instance of visible.values()) {
      if (instance.frame !== frame || instance.dead) continue;
      const node = instance.node;
      hostTrees
        .get(node)
        ?.forEach((axis) =>
          hosts.push({ axis, base: node.position, scaleY: 1, key: String(node.uniqueId) })
        );
    }
    return hosts;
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
      // Build hosts before climbers, regardless of planting order.
      const mature = glass || bed.growth >= 0.995;
      const scaleY = glass
        ? 1
        : mature
          ? Math.floor(Math.max(0, (bed.forest - 0.25) / 0.75) * 32) / 32
          : -1;
      if (canopyScale !== scaleY) dirty = true;
      canopyScale = scaleY;
      let hosts: Host[] | undefined;
      const visit = (id: number, plot: FlowerPlot, x: number, z: number, vines: boolean) => {
        if ((kindOf(plot.genes) === 'vine') !== vines) return;
        if (vines && dirty) {
          hosts ??= supports(mature, scaleY);
          const runner = climbingPath({ x, z }, plot.genes, plan, hosts, paths, mature);
          if (runner) routes.set(id, runner);
          else routes.delete(id);
        } else if (!vines) routes.delete(id);
        draw(id, plot, x, z, distanceSquared);
      };
      for (const vines of [false, true]) {
        bed.flowers?.forEach((p, i) => visit(-1 - i, p, flowerBeds[i].x, flowerBeds[i].z, vines));
        if (bed.plants) for (const p of bed.plants) visit(p.id, p, p.x, p.z, vines);
      }
      dirty = false;
    }
    for (const [id, instance] of visible) {
      if (instance.frame === frame) continue;
      instance.node.dispose();
      visible.delete(id);
      routes.delete(id);
    }
    if (!visible.size) {
      rooms.clear();
      dirty = true;
    }
  };
}
