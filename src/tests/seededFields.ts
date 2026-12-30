import { newBiosphere } from '@/models/biology/Biosphere';
import { pioneerSeed } from '@/models/biology/FlowerGenes';
import { newStand, standLimit, tankLimit } from '@/models/biology/Outdoor';
import { SEEDER, type Site } from '@/models/machines/Irrigation';

// District tests start with mature moss on conditioned soil. An empty,
// fully primed seeder no longer supplies greenery to the atmosphere.
export function planted(sites: readonly Site[]) {
  const bio = newBiosphere();
  bio.research = 18;
  bio.stands = {};
  for (const site of sites) {
    if (site.blueprintId !== SEEDER) continue;
    const { x, z } = site.globalPosition ?? site.position;
    bio.patches['field:' + site.id] = { x, z, carry: 0, quality: 0.5, radius: 8 };
    bio.stands[site.id] = {
      ...newStand(),
      water: tankLimit,
      dampness: 1,
      serial: standLimit,
      plants: Array.from({ length: standLimit }, (_, i) => ({
        id: i + 1,
        x: 4 * Math.cos((i * 2 * Math.PI) / standLimit),
        z: 4 * Math.sin((i * 2 * Math.PI) / standLimit),
        age: 0,
        genes: pioneerSeed('moss'),
        growth: 1,
      })),
    };
  }
  return bio;
}
