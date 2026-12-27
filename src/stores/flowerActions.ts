import { DOME, LAB, researchers } from '@/models/biology/Biosphere';
import {
  crossFlower,
  flowerBeds,
  validFlower,
  type Dials,
  type FlowerGenes,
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
      blueprint === LAB ? 'Choose an active research center.' : 'Choose an active living dome.'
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
  if (!validFlower(genes)) throw Error('Invalid flower traits.');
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
  if (level >= traits.length) throw Error('All flower controls are unlocked.');
  const stock = unitFor(draft.production, id).stock;
  if (!stock.soil) throw Error('Load one Soil into the research center.');
  stock.soil--;
  bio.flowerStudy = level + 1;
  return 'Unlocked flower ' + traits[level] + ' control.';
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
    throw Error('Study flowers to unlock that control.');
  const child = crossFlower(seed(draft, aStackId), seed(draft, bStackId), dials);
  const remaining = draft.items.filter((i) => i.stackId !== aStackId && i.stackId !== bStackId);
  draft.items = addSeeds(remaining, child, 1);
  return child.name + ' seed added to inventory.';
}

export function harvestFlower(draft: ProductionDraft, id: string, index: number) {
  const { plot } = specimen(draft, id, index);
  if (plot.growth !== 1) throw Error('Wait for a mature flower.');
  draft.items = addSeeds(draft.items, plot.genes, 2);
  plot.growth = 0.55;
  return 'Collected two ' + plot.genes.name + ' seeds.';
}

export function plantFlower(draft: ProductionDraft, id: string, index: number, stackId: string) {
  const { dome, plot } = specimen(draft, id, index);
  if (dome.nutrients < sowCost) throw Error('Feed the dome before planting.');
  const genes = seed(draft, stackId);
  draft.items = draft.items.filter((i) => i.stackId !== stackId);
  dome.nutrients -= sowCost;
  plot.genes = { ...genes };
  plot.growth = 0;
  return genes.name + ' planted.';
}
