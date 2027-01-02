import { validateShip, legacyShip } from '@/models/starship/ShipState';
import { validBindings, validQuestId } from '@/models/ControlBindings';
import { equipment, readFrame } from '@/models/common/character/Workshop';
import { validateColony, restoreLegacyColony } from '@/models/ColonyState';
import { isQualityMode } from '@/models/performance/QualityProfiles';
import { restorePlaytest } from '@/models/machines/OnboardingMetrics';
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

function check(ok: boolean, value: unknown) {
  if (!ok) throw Error('Invalid game save.');
  return value;
}
const record = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown) => Array.isArray(v) && v.every((item) => typeof item === 'string');

export const gameValidators: Validators = {
  pioneerWrecks(value: any) {
    if (
      !value ||
      value.version !== 1 ||
      !Array.isArray(value.wrecks) ||
      value.wrecks.length > 10000
    )
      throw Error('Invalid Pioneer wreck records.');
    const ids = new Set<string>();
    for (const wreck of value.wrecks) {
      const p = wreck?.anchor;
      if (
        typeof wreck?.id !== 'string' ||
        !/^[\w-]{1,120}$/.test(wreck.id) ||
        (wreck.owner !== undefined &&
          (typeof wreck.owner !== 'string' || !wreck.owner.trim() || wreck.owner.length > 120)) ||
        ids.has(wreck.id) ||
        !p ||
        ![p.x, p.y, p.z].every(Number.isFinite) ||
        p.x < 0 ||
        p.x >= 18432 ||
        p.z < 0 ||
        p.z >= 9216 ||
        !Number.isFinite(wreck.speed) ||
        wreck.speed < 0 ||
        wreck.speed > 1e6
      )
        throw Error('Invalid Pioneer wreck.');
      if (
        !Array.isArray(wreck.items) ||
        wreck.items.some(
          (item: any) =>
            !item || typeof item.stackId !== 'string' || !item.stackId || !item.position
        )
      )
        throw Error('Invalid Pioneer wreck stack.');
      inventory(wreck.items);
      ids.add(wreck.id);
    }
    return value;
  },
  starship: validateShip,
  legacyShip,
  colony: validateColony,
  legacyColony: (v) => validateColony(restoreLegacyColony(v)),
  buildGrid: (v) => check(v === 'off' || v === 'guides' || v === 'snap', v),
  terrCMode: (v) => check(v === 'tracks' || v === 'dig' || v === 'tunnel', v),
  quality: (v) => check(isQualityMode(v), v),
  flag: (v) => check(v === '1' || v === '0', v),
  identity: (v) => check(typeof v === 'string' && !!v.trim(), v),
  levels: (v) => check(typeof v === 'string', v),
  strings: (v) => check(strings(v), v),
  playtest: (v) => check(!!restorePlaytest(v), v),
  position(v: any) {
    const point = v?.position ?? v;
    return check(
      [point?.x, point?.z].every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
      v
    );
  },
  navigation(v: any) {
    return check(
      record(v) &&
        (v.waypoint == null || (Number.isFinite(v.waypoint.x) && Number.isFinite(v.waypoint.z))) &&
        (v.waypointLabel === undefined ||
          (typeof v.waypointLabel === 'string' &&
            !!v.waypointLabel.trim() &&
            v.waypointLabel.length <= 100)) &&
        (v.waypointQuestId == null || validQuestId(v.waypointQuestId)) &&
        (v.planningWaterLevel === undefined ||
          (Number.isFinite(v.planningWaterLevel) &&
            v.planningWaterLevel >= 0 &&
            v.planningWaterLevel <= 512)),
      v
    );
  },
  guidance(v: any) {
    return check(
      record(v) &&
        (v.version === undefined || v.version === 1) &&
        (v.trackedQuestId == null || validQuestId(v.trackedQuestId)) &&
        (v.submittedIds === undefined ||
          (Array.isArray(v.submittedIds) && v.submittedIds.every(validQuestId))) &&
        ['questsVisible', 'waypointsVisible', 'entrancesVisible'].every(
          (k) => !(k in v) || typeof v[k] === 'boolean'
        ),
      v
    );
  },
  bindings: (v) => check(validBindings(v), v),
  recipe(v: any) {
    return check(
      typeof v?.recipe === 'string' && (v.live === undefined || typeof v.live === 'string'),
      v
    );
  },
  favorites(v) {
    const allowed = equipment(Infinity, true, true, true);
    return check(
      Array.isArray(v) &&
        v.every(
          (item) =>
            typeof item?.name === 'string' &&
            !!item.name.trim() &&
            (item.revision === undefined || typeof item.revision === 'string') &&
            !!readFrame(item.frame, allowed)
        ),
      v
    );
  },
  settings: (v) =>
    check(
      Array.isArray(v) &&
        v.every((item) => typeof item?.name === 'string' && typeof item.value === 'boolean'),
      v
    ),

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
    const state = restoreProduction(value);
    delete state.waterSummary;
    if (state.waterCredits) {
      const credits = Object.values(state.waterCredits);
      state.waterSummary = {
        pending: credits.filter((c) => c.status === 'pending').map((c) => c.id),
        applied: credits.some((c) => c.status === 'applied'),
      };
    }
    return state;
  },
  constructionPayments(value) {
    if (value === undefined) throw Error('Missing construction journal.');
    return restoreConstructionPayments(value);
  },
  polar,
  deposits(value) {
    const { keys, rows } = value as { keys: unknown[]; rows: unknown[] };
    if (keys.length !== rows.length) throw Error('Missing polar ledger entries.');
    const spent: Record<string, number> = {};
    for (let i = 0; i < rows.length; i++) {
      const row = polar(rows[i]);
      if (keys[i] !== row.key) throw Error('Mismatched polar stock record.');
      spent[row.key] = row.spent;
    }
    return spent;
  },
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
