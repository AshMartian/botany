import { availableParts, colonyLevel, initial, type ColonyData } from '@/models/ColonyState';
import type { SaveTransaction } from './saves';
import { COLONY_KEY } from './saves/gameKeys';
import { publishRecord } from './GameRecords';
import WorldManager from '@/models/terrain/WorldManager';
import type { SpatialContext } from '@/models/machines/Spatial';

export function waterContext(data: ColonyData): SpatialContext {
  const origin = WorldManager.getGlobalPlayerPosition();
  return {
    engineOrigin: WorldManager.getSpatialOrigin(),
    resourceFrame: data.waterFrame ?? { version: 1, origin: { x: origin.x, z: origin.z } },
  };
}

// A synchronous planning API. Only its enclosing logical transaction can
// commit the result. It never exposes a live Pinia record to the planner.
export class ColonyDraft {
  dirty = false;
  constructor(readonly data: ColonyData) {}
  get level() {
    return colonyLevel(this.data);
  }
  get activeCore() {
    const core = this.data.core;
    return (availableParts(this.data).core as Record<string, string>)[core] === ''
      ? core
      : 'Standard';
  }
  get range() {
    return this.data.upgrades.includes('prospecting') ? 2 : 1;
  }
  get drillCost() {
    return (
      (this.data.upgrades.includes('mining') ? 15 : 30) * (this.activeCore === 'Seismic' ? 0.8 : 1)
    );
  }
  get baseFlightTime() {
    return this.data.upgrades.includes('logistics') ? 40 : 60;
  }
  get flightTime() {
    return this.baseFlightTime * (this.activeCore === 'Orbital' ? 0.85 : 1);
  }
  get flightRate() {
    return this.baseFlightTime / this.flightTime;
  }
  waterContext() {
    return waterContext(this.data);
  }
  stage(fields: Partial<ColonyData> = {}) {
    Object.assign(this.data, fields);
    this.dirty = true;
  }
}

export async function readColony(tx: SaveTransaction) {
  return new ColonyDraft((await tx.readJSON<ColonyData>(COLONY_KEY, 'colony')) ?? initial());
}
export async function stageColony(tx: SaveTransaction, draft: ColonyDraft) {
  if (!draft.dirty) return;
  await tx.saveJSON(COLONY_KEY, draft.data, 'colony');
  const normalized = await tx.readJSON<ColonyData>(COLONY_KEY);
  if (!normalized) throw Error('Missing staged colony.');
  return normalized;
}
export function publishColony(live: ColonyData, saved: ColonyData) {
  const people = new Map(live.residents.map((r) => [r.id, r]));
  const residents = saved.residents.map((next) => {
    const previous = people.get(next.id);
    if (!previous) return next;
    if (!next.meal) delete previous.meal;
    if (!next.mealSeconds) delete previous.mealSeconds;
    if (!next.dome) delete previous.dome;
    if (!next.resumeDome) delete previous.resumeDome;
    return Object.assign(previous, next);
  });
  Object.assign(live, { ...saved, residents });
  publishRecord(COLONY_KEY, saved);
}

export type ColonyEdit = (
  data: ColonyData,
  production?: import('@/models/machines/Production').ProductionState
) => boolean | void;
export type OwnedColonyEdit = (edit: ColonyEdit, includeProduction?: boolean) => Promise<boolean>;
