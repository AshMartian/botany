import { copyPlan } from '@/models/building/FloorPlan';
import { domeItems } from '@/models/building/DomeFurniture';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { v4 as uuid } from 'uuid';
import { restoreProduction } from '@/models/machines/Production';
import { restoreConstructionPayments } from '@/models/machines/ConstructionPayment';
import type { TerrainChunkData } from '@/stores/terrainStore';
import type { Validators } from './protocol';

// Legacy stacks can lack an identity or slot. Preserve their contents,
// rejecting ambiguous saved rows instead of dropping them during hydration.
function inventory(value: unknown) {
  if (!Array.isArray(value)) throw Error('Invalid saved inventory.');
  const used = new Set<string>();
  for (const [index, item] of value.entries()) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !item.id ||
      !Number.isFinite(item.quantity) ||
      item.quantity <= 0
    )
      throw Error('Invalid saved inventory item.');
    item.stackId ??= uuid();
    item.position ??= { type: 'inventory', index };
    if (
      typeof item.stackId !== 'string' ||
      !item.stackId ||
      used.has(item.stackId) ||
      !['inventory', 'hotbar'].includes(item.position.type) ||
      !Number.isSafeInteger(item.position.index) ||
      item.position.index < 0
    )
      throw Error('Invalid saved inventory stack.');
    used.add(item.stackId);
  }
  return value;
}

function polar(value: unknown) {
  const record = value as { key: string; spent: number };
  if (
    typeof record?.key !== 'string' ||
    !record.key.startsWith('polar-v1:') ||
    !Number.isFinite(record.spent) ||
    record.spent < 0
  )
    throw Error('Invalid polar stock record.');
  return record;
}

export const gameValidators: Validators = {
  inventory,
  pendingShovel(value) {
    const claim = value as Record<string, unknown>;
    const id = (v: unknown) => typeof v === 'string' && !!v;
    if (
      !claim ||
      !id(claim.id) ||
      !id(claim.player) ||
      !id(claim.revision) ||
      (claim.previousProof !== null && !id(claim.previousProof)) ||
      claim.previousProof === claim.id ||
      !claim.previousBeds ||
      typeof claim.previousBeds !== 'object' ||
      Array.isArray(claim.previousBeds)
    )
      throw Error('Invalid shovel claim.');
    if (claim.experience !== undefined) {
      const gain = claim.experience as { source: string; amount: number };
      const valid =
        gain &&
        Object.keys(gain).length === 2 &&
        (gain.source === 'terrain.iron'
          ? gain.amount === 1 || gain.amount === 2
          : (gain.source === 'terrain.water' || gain.source === 'terrain.regolith') &&
            gain.amount === 1);
      if (!valid) throw Error('Invalid terrain experience.');
    }
    inventory(claim.previousItems);
    return claim;
  },
  inventoryLoad(value) {
    const legacy = Array.isArray(value) && value.some((item) => !item?.stackId || !item?.position);
    return { items: inventory(value), legacy };
  },
  production(value) {
    if (value === undefined) throw Error('Missing production draft.');
    return restoreProduction(value);
  },
  constructionPayments(value) {
    if (value === undefined) throw Error('Missing construction journal.');
    return restoreConstructionPayments(value);
  },
  polar,
  deposits: (value) => (value as unknown[]).map(polar),
  buildings(value) {
    const buildings = value as PlacedBuildingData[];
    for (const site of buildings) {
      if (
        site.floorPlan &&
        (site.blueprintId !== 'residential_tower_01' || !copyPlan(site.floorPlan))
      )
        delete site.floorPlan;
      if (site.domeFurniture !== undefined) {
        const items = domeItems(site);
        if (items.length) site.domeFurniture = items;
        else delete site.domeFurniture;
      }
    }
    return buildings;
  },
  atlasPatches: (value) =>
    (value as TerrainChunkData[]).filter((chunk) =>
      chunk.splatOverrides?.some((texel) => texel.r > 0 || texel.g > 0)
    ),
};
