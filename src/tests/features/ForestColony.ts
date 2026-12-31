import { seedSites } from '@/tests/persistence/gameStorage';
import '@/stores/terrainStore';
import { DOME, COMPOSTER, LAB, newBiosphere } from '@/models/biology/Biosphere';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMachineStore } from '@/stores/machineStore';
import { quoteLine, type SiteLine } from '@/models/building/SitePlan';
import { unitFor } from '@/models/machines/Production';
import { useBuildingStore, type PlacedBuildingData as Site } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';

function site(id: string, blueprintId: string, x: number, z: number, yaw = 0): Site {
  return {
    id,
    blueprintId,
    anchorVersion: 2,
    position: { x, y: 0, z },
    rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
    placedByPlayerId: 'settlement',
  };
}

// A level, powered research settlement. Each step runs the actual production,
// gardening and settlement clocks. Only the founder has an inlet.
export async function forestColony(regolith = 32) {
  const colony = useColonyStore();
  const production = useProductionStore();
  const buildings = useBuildingStore();
  const machines = useMachineStore();
  usePlayerStore().setPlayerId('settlement');
  await useInventoryStore().initializeInventory('settlement');
  if (!(await production.load())) throw Error(production.message);
  const founder = site('iris', DOME, 0, 0);
  founder.lineage = { generation: 1, hue: 186, lobes: 9, vigor: 0.73 };
  const sites = [
    founder,
    site('home', 'residential_tower_01', 0, 20, Math.PI),
    site('soil', COMPOSTER, -11, 14, 0.6),
    site('lab', LAB, 12.4, 19, Math.PI),
    site('tank', 'water_tank_01', -10, 21),
    site('west', 'wind_turbine_01', -8, 29),
    site('east', 'wind_turbine_01', 8, 29),
  ];
  buildings.placedBuildings = sites;
  await seedSites(sites);
  const bio = newBiosphere();
  bio.research = 96;

  const d = colony.data;
  d.clock = 0;
  d.settlers = 2;
  d.food = 4;
  d.stored.tank = 24;
  if (
    !(await colony.edit((data) => {
      Object.assign(data, d);
    }))
  )
    throw Error(colony.message);
  const belt: SiteLine = {
    id: 'feed',
    from: 'soil',
    to: 'iris',
    item: 'soil',
    kind: 'belt',
    bends: [],
    reserve: 0,
    fast: false,
    paused: false,
    sections: 0,
    progress: 0,
  };
  const quote = quoteLine(belt, sites, []);
  if (quote.issue) throw Error(quote.issue);
  belt.sections = quote.sections;
  if (
    !(await production.transact(({ production: state }) => {
      state.biology = bio;
      state.lines = [belt];
      unitFor(state, 'soil').stock.regolith = regolith;
      return '';
    }))
  )
    throw Error(production.message);
  async function step() {
    const sites = buildings.placedBuildings;
    const count = sites.length;
    const grid = machines.powerGridStats;
    await colony.tick(
      buildings.placedBuildings,
      machines.irrigation,
      grid.efficiency,
      grid.netPowerKw
    );
    if (colony.message) throw Error(colony.message);
    await production.tick();
    if (production.message) throw Error(production.message);
    return sites.length > count ? sites[sites.length - 1] : undefined;
  }
  function report() {
    const sites = buildings.placedBuildings;
    const d = colony.data;
    const state = production.data;
    const bio = state.biology;
    if (!bio) throw Error('Missing biology');
    const stock = state.units.soil.stock;
    const domes = sites.filter((s) => s.blueprintId === DOME);
    const reclaimed = regolith - stock.regolith;
    const delivered = reclaimed - (stock.soil ?? 0);
    return {
      second: d.clock,
      domes: domes.length,
      generation: Math.max(...domes.map((s) => s.lineage?.generation ?? 1)),
      mature: domes.filter((s) => bio.beds[s.id]?.growth === 1).length,
      reclaimed,
      delivered,
      consumed: delivered - (state.units.iris?.stock.soil ?? 0),
      food: d.food,
      harvest: bio.beds.iris?.garden?.produce ?? 0,
      received: d.gardenReceipts.iris ?? 0,
      settlers: d.settlers,
      visits: d.residents.filter((r) => r.dome).map((r) => r.name),
    };
  }
  return {
    get sites() {
      return buildings.placedBuildings;
    },
    step,
    production,
    buildings,
    report,
    colony,
  };
}
