import type { Point2 } from '@/models/machines/Spatial';
import { groundIssue, groundPlan } from '@/models/biology/GroundPlan';
import { addPlant } from '@/models/biology/GrovePlants';
import { homePlanters, fitsSocket, seedSize } from '@/models/biology/HomePlanters';
import { DOME, GLASSHOUSE, LAB, researchers } from '@/models/biology/Biosphere';
import {
  crossFlower,
  flowerBeds,
  validFlower,
  type Dials,
  type FlowerGenes,
  type FlowerPlot,
} from '@/models/biology/FlowerGenes';
import { gardenThreshold, sowCost } from '@/models/biology/Garden';
import { FlowerSeed } from '@/models/inventory/items/Biology';
import { unitFor } from '@/models/machines/Production';
import { useBuildingStore } from './buildingStore';
import { useColonyStore } from './colonyStore';
import { planInventoryAddition, useInventoryStore, type ProductionDraft } from './inventoryStore';
import { useMachineStore } from './machineStore';

// Resolve live facilities and the actual saved stacks inside the queued transaction.
// A player can move a seed, turn off a lab or harvest again while a save is pending.
function station({ production }: ProductionDraft, id: string, blueprint: string) {
  const site = useBuildingStore().placedBuildings.find((s) => s.id === id);
  const bio = production.biology;
  if (
    !bio ||
    !site ||
    site.blueprintId !== blueprint ||
    production.recovery?.['building:' + id]?.phase === 'reserved' ||
    !useMachineStore().isMachineEnabled(id)
  )
    throw Error(
      blueprint === LAB ? 'Choose an active research center.' : 'Choose an active planting site.'
    );
  return bio;
}

function lab(draft: ProductionDraft, id: string) {
  const bio = station(draft, id, LAB);
  if (bio.research < 96) throw Error('Complete Lantern moths research first.');
  const grid = useMachineStore().powerGridStats;
  if (
    grid.totalGenerationKw <= 0 ||
    grid.efficiency < 1 ||
    !researchers(useColonyStore().data).length
  )
    throw Error('The research center needs full power and an available researcher.');
  return bio;
}

function specimen(draft: ProductionDraft, id: string, index: number) {
  const bio = station(draft, id, DOME);
  const dome = bio.beds[id];
  if (!dome || dome.health === 0) throw Error('Choose a living dome.');
  if (bio.research < 70 || dome.growth < gardenThreshold)
    throw Error('Research forest succession and grow the dome to 72% first.');
  const plot = dome.flowers?.[index];
  if (!Number.isInteger(index) || !flowerBeds[index] || !plot || !validFlower(plot.genes))
    throw Error('Choose an established flower plot.');
  return { dome, plot };
}

function seed({ items }: ProductionDraft, stackId: string) {
  const matches = items.filter((i) => i.stackId === stackId);
  const item = matches[0];
  if (
    typeof stackId !== 'string' ||
    !stackId ||
    matches.length !== 1 ||
    item.id !== 'flower_seed' ||
    item.quantity !== 1 ||
    item.stackable !== false ||
    item.maxStackSize !== 1 ||
    !validFlower(item.flower)
  )
    throw Error('Select a viable seed from inventory.');
  return item.flower;
}

function addSeeds(items: ProductionDraft['items'], genes: FlowerGenes, quantity: 1 | 2) {
  if (!validFlower(genes)) throw Error('Invalid plant traits.');
  const plan = planInventoryAddition(
    items,
    new FlowerSeed(quantity, genes).serialize(),
    useInventoryStore().maxInventorySize
  );
  if (plan.added !== quantity)
    throw Error(
      quantity === 2
        ? 'Clear two inventory slots for seeds.'
        : 'Clear an inventory slot for the new seed.'
    );
  return plan.items;
}

const traits = ['size', 'petals', 'curl'] as const;
export function studyFlowers(draft: ProductionDraft, id: string) {
  const bio = lab(draft, id);
  const level = bio.flowerStudy ?? 0;
  if (level >= traits.length) throw Error('All plant controls are unlocked.');
  const stock = unitFor(draft.production, id).stock;
  if (!stock.soil) throw Error('Load one Soil into the research center.');
  stock.soil--;
  bio.flowerStudy = level + 1;
  return level === 1
    ? 'Unlocked foliage, lobes and petals.'
    : 'Unlocked plant ' + traits[level] + ' control.';
}

export function spliceSeeds(
  draft: ProductionDraft,
  id: string,
  aStackId: string,
  bStackId: string,
  dials: Dials = {}
) {
  const level = lab(draft, id).flowerStudy ?? 0;
  if (aStackId === bStackId) throw Error('Choose two different seed packets.');
  if (traits.slice(level).some((key) => dials?.[key] !== undefined))
    throw Error('Study plants to unlock that control.');
  const child = crossFlower(seed(draft, aStackId), seed(draft, bStackId), dials);
  const remaining = draft.items.filter((i) => i.stackId !== aStackId && i.stackId !== bStackId);
  draft.items = addSeeds(remaining, child, 1);
  return child.name + ' seed added to inventory.';
}

export function harvestFlower(draft: ProductionDraft, id: string, index: number) {
  const { plot } = specimen(draft, id, index);
  return collectPlant(draft, plot);
}

export function plantFlower(draft: ProductionDraft, id: string, index: number, stackId: string) {
  const { dome, plot } = specimen(draft, id, index);
  if (dome.nutrients < sowCost) throw Error('Feed the dome before planting.');
  dome.nutrients -= sowCost;
  plot.genes = takeSeed(draft, stackId);
  const genes = plot.genes;
  plot.growth = 0;
  return genes.name + ' planted.';
}

export type PlantAction =
  | { kind: 'plant'; point: Point2; stackId: string }
  | { kind: 'collect' | 'thin'; plantId: number }
  | { kind: 'spread'; enabled: boolean }
  | { kind: 'pot'; slot: string; stackId: string }
  | { kind: 'pickPot'; slot: string };

function takeSeed(draft: ProductionDraft, stackId: string) {
  const genes = seed(draft, stackId);
  draft.items = draft.items.filter((item) => item.stackId !== stackId);
  return { ...genes };
}

function collectPlant(draft: ProductionDraft, plot: FlowerPlot) {
  if (plot.growth !== 1) throw Error('Wait for the plant to mature.');
  draft.items = addSeeds(draft.items, plot.genes, 2);
  plot.growth = 0.55;
  return 'Collected two ' + plot.genes.name + ' seeds.';
}

export function managePlants(draft: ProductionDraft, id: string, action: PlantAction) {
  const sites = useBuildingStore().placedBuildings;
  const site = sites.find((s) => s.id === id);
  if (!site) throw Error('Choose an available planting site.');
  const bio = station(draft, id, site.blueprintId);
  if (action.kind === 'pot' || action.kind === 'pickPot') {
    const fixture = homePlanters(site).find((slot) => slot.id === action.slot);
    if (!fixture) throw Error('Choose an available planter.');
    const planters = (bio.planters ??= {});
    const pots = (planters[id] ??= {});
    if (action.kind === 'pickPot') {
      if (!pots[action.slot]) throw Error('Plant a seed here first.');
      return collectPlant(draft, pots[action.slot]);
    }
    const genes = seed(draft, action.stackId);
    if (!fitsSocket(genes, fixture.socket))
      throw Error(
        genes.name +
          ' needs a ' +
          seedSize(genes).toLowerCase() +
          ' socket or larger. Try a grove floor.'
      );
    pots[action.slot] = { genes: takeSeed(draft, action.stackId), growth: 0 };
    return genes.name + ' planted.';
  }
  const glass = site.blueprintId === GLASSHOUSE;
  const h = bio.beds[id];
  if ((!glass && site.blueprintId !== DOME) || !h || h.health === 0)
    throw Error('Choose a living dome or Glasshouse Forest.');
  if (!glass && (h.growth < gardenThreshold || bio.research < 70))
    throw Error('Study forest succession and reach 72% dome growth.');
  if (action.kind === 'spread' && typeof action.enabled === 'boolean') {
    h.pauseSeeding = !action.enabled;
    return action.enabled ? 'Seed dispersal resumed.' : 'Seed dispersal paused.';
  }
  if (action.kind === 'plant') {
    if (!h.plants) throw Error('Grow the forest to 25% to open the floor for planting.');
    const issue = groundIssue(groundPlan(site, h, glass, sites), action.point, h);
    if (issue) throw Error(issue);
    if (h.nutrients < sowCost) throw Error('Feed the grove before planting.');
    const genes = takeSeed(draft, action.stackId);
    addPlant(h, genes, action.point, 'sown');
    h.nutrients -= sowCost;
    return genes.name + ' planted.';
  }
  if (action.kind === 'collect' || action.kind === 'thin') {
    const plant = h.plants?.find((p) => p.id === action.plantId);
    if (!plant) throw Error('Select a living plant.');
    if (action.kind === 'collect') return collectPlant(draft, plant);
    if (plant.source === 'wild') throw Error('Keep the wild seed source.');
    h.plants = h.plants?.filter((p) => p.id !== plant.id);
    return 'Cleared ' + plant.genes.name + '.';
  }
  throw Error('Choose a plant action.');
}
