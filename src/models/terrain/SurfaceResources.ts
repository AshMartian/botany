import alea from 'alea';
import { createNoise2D, createNoise3D } from 'simplex-noise';
import type { ResourceNode, VertexProperties } from '@/stores/terrainStore';

// Node IDs and the order of each seeded draw are part of a saved district.
// Keep placement independent of asset loading, spawner constructors and the camera.
const fields = [
  { type: 'iron', padding: 10, min: 1, max: 5, chance: (n: number) => 0.5 + n * 0.7 },
  { type: 'water', padding: 15, min: 0, max: 2, chance: (n: number) => 0.05 + n * 0.15 },
] as const;

export function surfaceResourceNodes(
  chunkX: number,
  chunkZ: number,
  size: number,
  soil?: VertexProperties,
  address = `${chunkX}_${chunkZ}`
): ResourceNode[] {
  const seed = `mars_terrain_${address}`;
  const noise = createNoise2D(alea(`${seed}_resources`));
  const density = (noise(chunkX * 0.1, chunkZ * 0.1) + 1) * 0.5;
  const nodes: ResourceNode[] = [];
  let depth: ReturnType<typeof createNoise3D> | undefined;
  for (const { type, padding, min, max, chance } of fields) {
    const group = alea(`${seed}_${type}`);
    if (group() > chance(density)) continue;
    const count = min + Math.floor(group() * (max - min + 1));
    for (let i = 0; i < count; i++) {
      const rng = alea(`${seed}_${type}_${i}`);
      // Resource addresses use local x,y on the map, and z for elevation.
      const x = padding + rng() * (size - padding * 2);
      const y = padding + rng() * (size - padding * 2);
      const loose = type === 'iron' && rng() < 0.8;
      let quantity: number, z: number;
      if (type === 'iron') {
        quantity = loose ? 1 : 30 + Math.floor(rng() * 90);
        z = loose ? 0 : 1;
      } else {
        depth ??= createNoise3D(alea(`${seed}_deposits`));
        const n = depth(chunkX + x / size, chunkZ + y / size, i * 0.1) * 0.5 + 0.5;
        z = -2 + n * 4;
        quantity = 100 + Math.floor(rng() * 400);
        if (soil) wetSoil(soil, x, y, quantity, size);
      }
      nodes.push({
        nodeId: `${type}_${address}_${i}`,
        type,
        quantity,
        x,
        y,
        z,
        mined: false,
        loose,
      });
    }
  }
  return nodes;
}

// Preserve the original cumulative effect of the vent on default vertex properties.
// A speculative survey never creates soil or applies effects.
function wetSoil(soil: VertexProperties, cx: number, cy: number, quantity: number, size: number) {
  const radius = 10,
    intensity = quantity / 500;
  for (
    let x = Math.max(0, Math.floor(cx - radius));
    x < Math.min(size, Math.ceil(cx + radius));
    x++
  ) {
    for (
      let y = Math.max(0, Math.floor(cy - radius));
      y < Math.min(size, Math.ceil(cy + radius));
      y++
    ) {
      const distance = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      if (distance <= radius) {
        const factor = (1 - distance / radius) * intensity;
        soil.moisture = Math.min(1, soil.moisture + factor * 0.3);
      }
    }
  }
}

export function surfaceResourceSize(node: ResourceNode) {
  return node.type === 'water'
    ? 0.75 + Math.min(1, node.quantity / 500) * 0.55
    : 0.5 + (node.quantity / 120) * 1.5;
}
