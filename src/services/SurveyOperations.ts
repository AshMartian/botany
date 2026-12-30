import { geologyDiscoveries, registerSavedGeology } from '@/models/terrain/GeologyRegistration';
import { Vector3 } from '@babylonjs/core';
import type { InventoryItemWithPosition } from '@/stores/inventoryStore';
import type { ProductionState, ProductionSite } from '@/models/machines/Production';
import { candidatesNear, discoverOre, newOreState } from '@/models/terrain/UndergroundOre';
import {
  activeOreFrame,
  engineToOre,
  orePointToEngine,
  oreGeographicAddress,
} from '@/models/terrain/OreCoordinates';
import { SurveyMarkerCache } from '@/models/terrain/SurveyMarkerCache';
import WorldManager from '@/models/terrain/WorldManager';
import {
  containsSurveyPoint,
  newSurveyEquipment,
  recordSurveyDiscovery,
  advanceSurveyScouts,
  chargeSurveyDevice,
  surveyChargeQuote,
  type SurveyFootprint,
  type WaterSignal,
} from '@/models/terrain/SurveyEquipment';

export function surveyTerrainReady(fp: SurveyFootprint): boolean {
  const terrain = globalThis.terrainManager;
  if (fp.frame !== activeOreFrame() || !terrain) return false;
  const points = [fp.origin];
  if (fp.kind === 'circle')
    for (let i = 0; i < 8; i++)
      points.push({
        ...fp.origin,
        x: fp.origin.x + Math.cos((i * Math.PI) / 4) * fp.radius,
        z: fp.origin.z + Math.sin((i * Math.PI) / 4) * fp.radius,
      });
  else {
    const yaw = Math.atan2(fp.direction!.x, fp.direction!.z),
      half = (fp.angleDegrees! * Math.PI) / 360;
    for (const angle of [yaw - half, yaw, yaw + half])
      points.push({
        ...fp.origin,
        x: fp.origin.x + Math.sin(angle) * fp.radius,
        z: fp.origin.z + Math.cos(angle) * fp.radius,
      });
  }
  return points.every((point) => {
    const p = orePointToEngine(point);
    return !!globalThis.terrainManager?.sampleHeightAtEngine(p.x, p.z);
  });
}
export function nearbyWaterRadius(colony: { range: number; activeCore: string }) {
  return 24 + (colony.range >= 2 ? 12 : 0) + (colony.activeCore === 'Seismic' ? 12 : 0);
}
export function surveyWaterSignals(
  fp: SurveyFootprint,
  colony: {
    range: number;
    activeCore: string;
    data: {
      spent: Record<string, number>;
      waterFrame?: { version: 1; origin: { x: number; z: number } } | null | null;
    };
  }
): WaterSignal[] {
  const engine = orePointToEngine(fp.origin),
    cache = new SurveyMarkerCache();
  const origin = WorldManager.getSpatialOrigin();
  cache.refresh(
    engine,
    colony.range,
    origin,
    0,
    (x, z) => globalThis.terrainManager?.sampleHeightAtEngine(x, z) ?? null,
    colony.data.spent,
    colony.data.waterFrame ?? { version: 1, origin },
    colony.activeCore === 'Seismic'
  );
  return cache.points.flatMap((point) => {
    if (point.y === null) return [];
    const p = engineToOre(new Vector3(point.x, point.y, point.z));
    return containsSurveyPoint(fp, p)
      ? [{ key: point.key, x: p.x, z: p.z, frame: fp.frame, left: point.left }]
      : [];
  });
}
/** Discoveries and charge are installed into the same production draft by the caller. */
export function recordFieldSurvey(
  production: ProductionState,
  fp: SurveyFootprint,
  stack: string,
  source: 'scanner' | 'scout',
  colony: Parameters<typeof surveyWaterSignals>[1]
) {
  if (!surveyTerrainReady(fp))
    throw Error(
      'Survey area is still loading. Move onto loaded terrain and retry. No charge spent.'
    );
  const candidates = candidatesNear(
    fp.origin,
    fp.radius,
    (x, z) => {
      const p = orePointToEngine({ x, y: 0, z });
      return globalThis.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? null;
    },
    fp.frame
  )
    .filter((d) => containsSurveyPoint(fp, d.center))
    .map((d) => ({ ...d, geographicCenter: oreGeographicAddress(d.center) }));
  const previous = Object.keys(production.ore?.deposits ?? {}).length;
  registerSavedGeology(production);
  production.ore = discoverOre(
    production.ore ?? newOreState(),
    geologyDiscoveries(production, candidates)
  );
  const waterFp: SurveyFootprint =
    source === 'scanner' && fp.kind === 'circle'
      ? { ...fp, radius: nearbyWaterRadius(colony) }
      : fp;
  if (!surveyTerrainReady(waterFp))
    throw Error('Water survey area is still loading. No charge spent.');
  const signals = surveyWaterSignals(waterFp, colony);
  production.surveyEquipment = recordSurveyDiscovery(
    production.surveyEquipment ?? newSurveyEquipment(),
    source,
    stack,
    fp,
    signals,
    waterFp
  );
  return `${Object.keys(production.ore.deposits).length - previous} new ore veins · ${signals.length} water readings saved. No materials collected.`;
}

/** Reserve part of each host's existing 5 kW allocation before crafting or rover charging. */
export function chargeSurveyAtStations(
  state: ProductionState,
  items: InventoryItemWithPosition[],
  sites: ProductionSite[],
  power: (s: ProductionSite) => number,
  foot: Vector3 | null
) {
  const reserved = new Map<string, number>();
  let equipment = state.surveyEquipment;
  if (!equipment || !foot) return reserved;
  for (const [id, device] of Object.entries(equipment.devices)) {
    if (
      device.status !== 'Charging' ||
      !device.chargeStationId ||
      !items.some((i) => i.stackId === id && i.quantity === 1)
    )
      continue;
    const site = sites.find(
      (s) =>
        s.id === device.chargeStationId &&
        (s.blueprintId === 'replicator_01' || s.blueprintId === 'rover_pad_01')
    );
    if (!site || state.recovery?.['building:' + site.id]?.phase === 'reserved') continue;
    const p = site.globalPosition ? WorldManager.toGlobal(foot) : foot;
    const station = site.globalPosition ?? site.position;
    if (Math.hypot(p.x - station.x, p.y - station.y, p.z - station.z) > 9) continue;
    const budget = Math.max(0, 5 * power(site) - (reserved.get(site.id) ?? 0));
    const quote = surveyChargeQuote(device, 1);
    const factor = quote.kwh > 0 ? Math.min(1, budget / (quote.kwh * 3600)) : 0;
    if (factor <= 0) continue;
    equipment = chargeSurveyDevice(equipment, items, id, quote.charge * factor);
    const updated = equipment.devices[id];
    if (updated.charge < (device.kind === 'scanner' ? 8 : 100) - 1e-7) {
      updated.status = 'Charging';
      updated.chargeStationId = site.id;
    }
    reserved.set(site.id, (reserved.get(site.id) ?? 0) + quote.kwh * factor * 3600);
    equipment.chargedKwh = (equipment.chargedKwh ?? 0) + quote.kwh * factor;
  }
  state.surveyEquipment = equipment;
  return reserved;
}
export function advanceFieldScouts(
  state: ProductionState,
  items: InventoryItemWithPosition[],
  colony: Parameters<typeof surveyWaterSignals>[1],
  foot: Vector3 | null
) {
  if (!state.surveyEquipment || !foot) return;
  const completedIds: string[] = [];
  const advanced = advanceSurveyScouts(state.surveyEquipment, 1, {
    frame: activeOreFrame(),
    terrainReady: (mission) => {
      const device = Object.entries(state.surveyEquipment!.devices).find(
        ([, d]) => d.mission?.id === mission.id
      );
      return (
        !!device &&
        items.some((i) => i.stackId === device[0] && i.id === 'survey_scout' && i.quantity === 1) &&
        surveyTerrainReady(mission.footprint)
      );
    },
  });
  state.surveyEquipment = advanced.state;
  for (const mission of advanced.completed) {
    const entry = Object.entries(advanced.state.devices).find(
      ([, d]) => d.mission?.id === mission.id
    );
    if (entry) {
      recordFieldSurvey(state, mission.footprint, entry[0], 'scout', colony);
      completedIds.push(entry[0]);
    }
  }
}
