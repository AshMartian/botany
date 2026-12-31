import './colony-browser';
import { newBiosphere, newHabitat } from '../../src/models/biology/Biosphere';
import { newSoyTray } from '../../src/models/biology/Soy';
import { restoreResidents } from '../../src/services/Residents';

(window as any).__showcasePrepare = (
  rows: any[],
  units: any,
  lines: any[],
  inlets: any,
  names: any
) => {
  const biology = newBiosphere();
  biology.research = 96;
  biology.spliced = true;
  const soy: Record<string, unknown> = {},
    stored: Record<string, number> = {},
    residents: any[] = [];
  const next = structuredClone(units);
  for (const site of rows) {
    const id = site.id;
    if (['living_dome_01', 'mycelium_dome_01'].includes(site.blueprintId)) {
      biology.beds[id] = {
        ...newHabitat(id),
        growth: 1,
        forest: 1,
        nutrients: 120,
        health: 1,
        rootIntegrity: 1,
        contained: true,
        pods: 3,
        pollinators: 4,
        fruit: 24,
        garden: {
          plots: [
            { crop: 'cap', growth: 1 },
            { crop: 'berry', growth: 1 },
            { crop: 'melon', growth: 1 },
          ],
          produce: 0,
        },
      };
      next[id] = { stock: { soil: 24, water: 24 }, batches: 0, progress: 0 };
    }
    if (site.blueprintId === 'hydroponics_01') soy[id] = newSoyTray(14);
    if (site.blueprintId === 'water_tank_01') stored[id] = 432;
    if (site.blueprintId === 'habitat_dome_01' || site.blueprintId === 'residential_tower_01')
      for (let bed = 0; bed < 4; bed++)
        residents.push({
          id: residents.length + 1,
          home: id,
          bed,
          role: bed % 2 ? 'operate' : 'tend',
        });
  }
  next.air = { stock: { wire: 64 }, batches: 0, progress: 0 };
  next.carbon = { stock: { regolith: 64 }, batches: 0, progress: 0 };
  next.mirror = { stock: { silicon_wafer: 64 }, batches: 0, progress: 0 };
  next.depot = { stock: { iron: 64, wire: 32, regolith: 64, soil: 24 }, batches: 0, progress: 0 };
  next.lab = { stock: { soil: 12, water: 12, mycelium_culture: 4 }, batches: 0, progress: 0 };
  next.soil = { stock: { biomass: 64 }, batches: 0, progress: 0 };
  next.mill.stock.water = 24;
  return {
    biology,
    soy,
    units: next,
    lines,
    inlets,
    names,
    stored,
    residents: restoreResidents(residents, residents.length),
  };
};
