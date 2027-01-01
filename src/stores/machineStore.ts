import { solarOperation } from '@/models/machines/SolarArray';
import { effectiveDisabled, inActiveHours, overlapsNight, supportsActiveHours } from '@/models/machines/ActiveHours';
import { FLOODLIGHT } from '@/models/building/FloodlightSpec';
import { crewPower } from '@/services/Residents';
import { floodlightTarget, lampKw, requestedLight } from '@/models/machines/GrowLights';
import { ColonyDraft } from '@/services/ColonySession';
import { pendingWater } from '@/models/machines/UtilityTransfers';
import { gridReserve } from '@/models/machines/GridReserve';
import { climateActive, climateAt, SOL_SECONDS } from '@/models/MarsClimate';
import { worldPosition } from '@/models/machines/Spatial';
import { METHANE_GENERATOR, methanePowerKw } from '@/models/machines/MethaneGenerator';
import WorldManager from '@/models/terrain/WorldManager';
import { gardenOutlet } from '@/models/machines/GardenOutlet';
import { soyDemand } from '@/models/biology/Soy';
import { wiredSites, type SiteLine } from '@/models/building/SitePlan';
import { planResourceConsumption } from '@/models/inventory/ResourceCost';
import { SEEDER, MATURE_LITRES } from '@/models/machines/Irrigation';
import { useRecoveryStore } from './recoveryStore';
import { useUtilityStore } from './utilityStore';
// src/stores/machineStore.ts
import { useProductionStore } from './productionStore';
import {
  isModular,
  motorDemand,
  previewEnergy,
  type GridDispatch,
} from '@/models/machines/FactoryEnergy';
import type { ProductionState } from '@/models/machines/Production';
import { planPantry, useColonyStore } from './colonyStore';
import { routeWater, EXTRACTOR } from '@/models/machines/Irrigation';
import { defineStore } from 'pinia';
import {
  MachineActionContext,
  MachineDefinition,
  MachineRegistry,
  MachineRegistryStore,
  PowerGridStats,
  createFallbackMachineDefinition,
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
  usesAuxiliarySupply,
} from '@/models/machines/MachineSDK';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { IInventoryItem } from '@/models/inventory/InventoryItem';
import { PlacedBuildingData, useBuildingStore } from './buildingStore';
import { useInventoryStore } from './inventoryStore';
import { usePlayerStore } from './playerStore';

export type { PowerGridStats };

export type MachinePowerMode = 'grid' | 'auxiliary' | 'battery' | 'standby' | 'unpowered';

export interface MachineState {
  activeBuildingId: string | null;
  activeBlueprintId: string | null;
  isOpen: boolean;
  workshop: { yaw: number; pitch: number; zoom: number } | null;
  lastActionMessage: string | null;
}

/**
 * Static design capacity for plans and headless scenarios without a planet clock.
 * Live meters are computed from dispatch below, including local weather and storage.
 */
export function computePowerGridStats(
  placedBuildings: ReadonlyArray<Pick<PlacedBuildingData, 'id' | 'blueprintId' | 'factoryLayout'>>,
  disabledBuildingIds: Record<string, boolean> = {},
  registry: Pick<MachineRegistryStore, 'get'> = MachineRegistry,
  lines: readonly SiteLine[] = [],
  production?: ProductionState
): PowerGridStats {
  const wired = wiredSites(placedBuildings, disabledBuildingIds, lines);
  let totalGenerationKw = 0;
  let totalDemandKw = 0;
  let plantInput = 0,
    plantLoad = 0;
  const factories = new Set<string>();
  const boosts: number[] = [];
  let generatorCount = 0;
  let consumerCount = 0;

  for (const building of placedBuildings) {
    if (disabledBuildingIds[building.id]) {
      continue;
    }

    const def = registry.get(building.blueprintId);
    if (!def) {
      continue;
    }

    if (isModular(building)) {
      const unit = production?.units[building.id];
      const demand = motorDemand(unit);
      plantInput += unit?.meter?.inputKw ?? 0;
      plantLoad += demand;
      totalDemandKw += demand;
      factories.add(building.id);
      if (demand > 0) consumerCount++;
      continue;
    }
    const generationKw =
      building.blueprintId === METHANE_GENERATOR.host
        ? methanePowerKw(production?.units[building.id], 1, false)
        : getMachineGenerationKw(def);
    const demandKw = getMachineDemandKw(def) * (wired.has(building.id) ? 0.9 : 1);

    if (generationKw > 0) {
      totalGenerationKw += generationKw;
      generatorCount += 1;
    }

    if (usesAuxiliarySupply(def, wired.has(building.id))) boosts.push(demandKw);
    else if (demandKw > 0) {
      totalDemandKw += demandKw;
      consumerCount += 1;
    }
  }

  const ports = new Set(placedBuildings.map((s) => s.id));
  for (const node of production?.conveyorJunctions ?? []) ports.add(node.id);
  for (const line of lines) {
    if (
      line.kind !== 'belt' ||
      line.paused ||
      disabledBuildingIds[line.from] ||
      disabledBuildingIds[line.to]
    )
      continue;
    if (!ports.has(line.from) || !ports.has(line.to)) continue;
    if (factories.has(line.from) || factories.has(line.to)) plantLoad += line.fast ? 2 : 1;
    totalDemandKw += line.fast ? 2 : 1;
    consumerCount++;
  }
  for (const kw of boosts) {
    if (totalGenerationKw - totalDemandKw < kw) continue;
    totalDemandKw += kw;
    consumerCount++;
  }
  totalDemandKw = Math.round(totalDemandKw * 1000) / 1000;
  const netPowerKw = totalGenerationKw - totalDemandKw;
  // Only factory cable input competes with the remaining legacy loads.
  const otherKw = totalDemandKw - plantLoad;
  const rawEfficiency = otherKw <= 1e-7 ? 1 : (totalGenerationKw - plantInput) / otherKw;
  const efficiency = Math.max(0, Math.min(1, rawEfficiency));

  return {
    totalGenerationKw,
    totalDemandKw,
    netPowerKw,
    efficiency,
    generatorCount,
    consumerCount,
  };
}

export const useMachineStore = defineStore('machine', {
  state: (): MachineState => ({
    activeBuildingId: null,
    activeBlueprintId: null,
    isOpen: false,
    workshop: null,
    lastActionMessage: null,
  }),

  getters: {
    manuallyDisabled: () => useColonyStore().data.disabled,
    operatingWindows() {
      const off = new Set<string>();
      const offAtNight = new Set<string>();
      let changesAtNight = false;
      if (climateActive()) {
        for (const site of useBuildingStore().placedBuildings) {
          if (!site.activeHours || !supportsActiveHours(site)) continue;
          const point = site.globalPosition ?? worldPosition(site, WorldManager.getSpatialOrigin());
          const { localHour, nightSeconds } = climateAt(point, false);
          const active = inActiveHours(site.activeHours, localHour);
          const overnight = nightSeconds
            ? overlapsNight(site.activeHours, (24 * nightSeconds) / SOL_SECONDS)
            : active;
          if (!active) off.add(site.id);
          if (!overnight) offAtNight.add(site.id);
          if (active !== overnight) changesAtNight = true;
        }
      }
      return { off, offAtNight, changesAtNight };
    },
    scheduledOff(): ReadonlySet<string> {
      return this.operatingWindows.off;
    },
    disabledBuildingIds(): Record<string, boolean> {
      return effectiveDisabled(this.manuallyDisabled, this.scheduledOff);
    },
    activeDefinition(state): MachineDefinition | null {
      if (!state.activeBlueprintId) {
        return null;
      }

      if (state.activeBlueprintId === 'terr_a')
        return {
          ...createFallbackMachineDefinition('terr_a', {
            title: 'Terr-A',
            category: 'Operations',
            subtitle: 'Field robotics • Colony management',
          }),
          widgets: [],
        };
      const registered = MachineRegistry.get(state.activeBlueprintId);
      if (registered) {
        return registered;
      }

      const blueprint = BuildRegistry.getById(state.activeBlueprintId);
      return createFallbackMachineDefinition(state.activeBlueprintId, {
        title: blueprint?.name,
        subtitle: blueprint?.description,
        category: blueprint?.category,
      });
    },

    irrigation(): ReturnType<typeof routeWater> {
      return routeIrrigation(
        useProductionStore().data.lines ?? [],
        this.powerGridStats.efficiency,
        this.powerDispatch?.siteEfficiency
      );
    },
    // Climate updates once per simulated second. Sampling each fixed site here keeps
    // distant settlements independent of the operator's location and the active camera.
    renewableFactors(): ReadonlyMap<string, number> {
      const factors = new Map<string, number>();
      if (!climateActive()) return factors;
      for (const site of useBuildingStore().placedBuildings) {
        const solar = site.blueprintId === 'solar_array_01';
        if (!solar && site.blueprintId !== 'wind_turbine_01') continue;
        const weather = climateAt(
          site.globalPosition ?? worldPosition(site, WorldManager.getSpatialOrigin())
        );
        factors.set(site.id, solar ? solarOperation(weather).powerFactor : weather.windFactor);
      }
      return factors;
    },
    growLightTargets(): ReadonlyMap<string, number> {
      const levels = new Map<string, number>();
      const live = climateActive();
      for (const site of useBuildingStore().placedBuildings) {
        if (!lampKw(site.blueprintId)) continue;
        const point = site.globalPosition ?? worldPosition(site, WorldManager.getSpatialOrigin());
        const weather = live ? climateAt(point, false) : undefined;
        if (site.blueprintId === FLOODLIGHT.id) {
          levels.set(site.id, floodlightTarget(site.floodlight, weather));
        } else if (weather) {
          levels.set(site.id, requestedLight(weather.solarFactor, site.blueprintId));
        }
      }
      return levels;
    },
    powerDispatch(): GridDispatch {
      return previewEnergy(
        useProductionStore().data,
        useBuildingStore().placedBuildings,
        this.disabledBuildingIds,
        this.renewableFactors,
        this.growLightTargets
      );
    },
    gridReserve(): ReturnType<typeof gridReserve> {
      const state = useProductionStore().data;
      const sites = useBuildingStore().placedBuildings;
      const windows = this.operatingWindows;
      // A sleeping night shift still needs a reserve. Quote its peak without
      // charging or draining the real bank or changing any manual overrides.
      const forecast = windows.changesAtNight
        ? previewEnergy(
            state,
            sites,
            effectiveDisabled(this.manuallyDisabled, windows.offAtNight),
            this.renewableFactors,
            this.growLightTargets
          )
        : this.powerDispatch;
      return gridReserve(
        state,
        sites,
        this.powerDispatch.batteryKw,
        forecast.demandKw - forecast.boostKw + forecast.nightLightingKw
      );
    },
    powerGridStats(): PowerGridStats {
      // Existing power gates count battery supply as available and exclude power
      // committed to charging. Player-facing meters separate these flows.
      const d = this.powerDispatch;
      const totalGenerationKw = d.generatedKw + d.dischargingKw;
      const totalDemandKw = d.demandKw + d.chargingKw;
      const net = totalGenerationKw - totalDemandKw;
      return {
        totalGenerationKw,
        totalDemandKw,
        netPowerKw: Math.abs(net) < 1e-8 ? 0 : net,
        efficiency: d.gridEfficiency,
        generatorCount: [...d.generationKw.values()].filter((kw) => kw > 0).length,
        consumerCount: d.consumers,
      };
    },

    isCrewPowered(): (id: string) => boolean {
      const { gridEfficiency, siteEfficiency } = this.powerDispatch;
      return crewPower(this.disabledBuildingIds, gridEfficiency, siteEfficiency);
    },

    isMachineEnabled(state): (buildingId: string) => boolean {
      return (buildingId: string) => !this.disabledBuildingIds[buildingId];
    },

    getMachinePowerMode(state): (buildingId: string, blueprintId?: string) => MachinePowerMode {
      return (buildingId: string, blueprintId?: string): MachinePowerMode => {
        if (this.disabledBuildingIds[buildingId]) {
          return 'standby';
        }

        const buildingStore = useBuildingStore();
        const resolvedBlueprintId =
          blueprintId ??
          buildingStore.placedBuildings.find((b) => b.id === buildingId)?.blueprintId ??
          (buildingId === state.activeBuildingId ? state.activeBlueprintId : null);

        const def = resolvedBlueprintId ? MachineRegistry.get(resolvedBlueprintId) : undefined;
        if (
          resolvedBlueprintId === 'industrial_factory_01' &&
          buildingStore.placedBuildings.find((s) => s.id === buildingId)?.factoryLayout === 1
        ) {
          const meter = useProductionStore().data.units[buildingId]?.meter;
          if (meter?.connected && (meter.inputKw > 0 || meter.chargeKwh > 0)) return 'grid';
          return meter && (meter.chargeKwh > 0 || meter.drawKw > 0) ? 'battery' : 'unpowered';
        }
        if (resolvedBlueprintId === 'hauler_01')
          return (useProductionStore().data.units[buildingId]?.energyWh ?? 200) > 0
            ? 'battery'
            : 'unpowered';
        const demandKw = def ? getMachineDemandKw(def) : 0;
        const internalPowerKw = def ? getMachineInternalPowerKw(def) : 0;

        if (demandKw === 0 || (resolvedBlueprintId === FLOODLIGHT.id && this.powerDispatch.growLights.get(buildingId)?.demandKw === 0)) {
          return 'grid';
        }

        if (this.powerDispatch.auxiliary.has(buildingId)) return 'auxiliary';
        const stats = this.powerGridStats;
        if (this.powerDispatch?.siteEfficiency?.get(buildingId) === 0) return 'unpowered';
        if (stats.totalGenerationKw > 0) {
          return 'grid';
        }

        if (internalPowerKw >= demandKw) {
          return 'auxiliary';
        }

        return 'unpowered';
      };
    },

    isMachinePowered(): (buildingId: string, blueprintId?: string) => boolean {
      return (buildingId: string, blueprintId?: string): boolean => {
        const mode = this.getMachinePowerMode(buildingId, blueprintId);
        return mode === 'grid' || mode === 'auxiliary' || mode === 'battery';
      };
    },

    isMachineGridBoosted(): (buildingId: string, blueprintId?: string) => boolean {
      return (buildingId: string, blueprintId?: string): boolean => {
        const mode = this.getMachinePowerMode(buildingId, blueprintId);
        if (mode !== 'grid') {
          return false;
        }

        const stats = this.powerGridStats;
        return stats.totalGenerationKw > 0 && stats.netPowerKw >= 0;
      };
    },
  },

  actions: {
    async feedMoss(id: string) {
      const inventory = useInventoryStore();
      const buildings = useBuildingStore();
      const player = usePlayerStore().currentPlayerId;
      if (!player) return false;
      return inventory.withExclusiveAccess(player, async (commit, { editColony, room }) => {
        const site = buildings.placedBuildings.find((b) => b.id === id && b.blueprintId === SEEDER);
        const eligible = () =>
          site &&
          this.activeBuildingId === id &&
          inventory.loadout.hand?.id === 'nutrient_can' &&
          this.isMachinePowered(id, SEEDER) &&
          buildings.placedBuildings.includes(site) &&
          (site.irrigatedLitres ?? 0) < MATURE_LITRES;
        if (!site || !eligible()) return false;
        const before = inventory.items;
        const paid = planResourceConsumption(before, { Water: 1 });
        if (!paid || !(await commit(paid))) return false;
        // An irrigation tick can finish the bed while payment is queued.
        if (!eligible()) {
          await commit(before);
          return false;
        }
        const initial = site.irrigatedLitres ?? 0;
        const delivered = Math.min(1, MATURE_LITRES - initial);
        site.irrigatedLitres = initial + delivered;
        try {
          await buildings.saveIrrigation([id], room);
        } catch {
          site.irrigatedLitres = Math.max(0, site.irrigatedLitres - delivered);
          await commit(before);
          return false;
        }
        if (initial + delivered >= MATURE_LITRES) {
          const colony = useColonyStore();
          await colony.edit((d) => {
            d.green = true;
            d.xp += 10;
          }, editColony);
        }
        inventory.stroke = performance.now();
        return true;
      });
    },
    computePowerGridStats(
      placedBuildings?: ReadonlyArray<
        Pick<PlacedBuildingData, 'id' | 'blueprintId' | 'factoryLayout'>
      >
    ): PowerGridStats {
      if (!placedBuildings) return this.powerGridStats;
      return computePowerGridStats(
        placedBuildings,
        this.disabledBuildingIds,
        MachineRegistry,
        useProductionStore().data.lines,
        useProductionStore().data
      );
    },

    openWorkshop() {
      this.openMachine('terr_a', 'terr_a');
      this.workshop = { yaw: Math.PI - 0.31, pitch: 0.065, zoom: 0.91 };
    },

    openMachine(buildingId: string, blueprintId: string) {
      if (typeof document !== 'undefined' && document.pointerLockElement)
        document.exitPointerLock?.();
      useColonyStore().message = '';
      this.workshop = null;
      this.activeBuildingId = buildingId;
      this.activeBlueprintId = blueprintId;
      this.isOpen = true;
      this.lastActionMessage = null;
    },

    closeMachine() {
      this.workshop = null;
      this.isOpen = false;
      this.activeBuildingId = null;
      this.activeBlueprintId = null;
      this.lastActionMessage = null;
    },

    toggleMachineEnabled(buildingId: string, enabled?: boolean) {
      return useColonyStore().edit((d) => {
        if (enabled ?? d.disabled[buildingId]) delete d.disabled[buildingId];
        else {
          d.disabled[buildingId] = true;
          for (const r of d.residents) if (r.meal?.site === buildingId) delete r.meal;
        }
      });
    },

    async executeAction(actionId: string): Promise<string> {
      const target = this.activeBuildingId;
      const message = await this.runMachineAction(actionId);
      if (target === this.activeBuildingId) this.lastActionMessage = message;
      return message;
    },
    async runMachineAction(
      actionId: string,
      siteId?: string,
      siteBlueprintId?: string
    ): Promise<string> {
      const explicit = siteId
        ? useBuildingStore().placedBuildings.find(
            (site) =>
              site.id === siteId && (!siteBlueprintId || site.blueprintId === siteBlueprintId)
          )
        : undefined;
      const buildingId = siteId ? explicit?.id : this.activeBuildingId;
      const blueprintId = siteId ? explicit?.blueprintId : this.activeBlueprintId;
      const bp = blueprintId ? BuildRegistry.getById(blueprintId) : undefined;
      const def =
        siteId && blueprintId
          ? (MachineRegistry.get(blueprintId) ??
            createFallbackMachineDefinition(blueprintId, {
              title: bp?.name,
              subtitle: bp?.description,
              category: bp?.category,
            }))
          : this.activeDefinition;

      if (!buildingId || !blueprintId || !def) {
        const message = 'No active machine selected.';
        this.lastActionMessage = message;
        return message;
      }

      if (actionId === 'toggle-power') {
        if (!(await this.toggleMachineEnabled(buildingId))) {
          const message = 'Power change not saved. Try again.';
          if (this.activeBuildingId === buildingId) this.lastActionMessage = message;
          return message;
        }
        const isNowEnabled = this.isMachineEnabled(buildingId);
        const message = !this.manuallyDisabled[buildingId] && this.scheduledOff.has(buildingId)
          ? `${def.title} will resume during active hours.`
          : `${def.title} ${isNowEnabled ? 'powered online' : 'switched to standby'}.`;
        if (this.activeBuildingId === buildingId) this.lastActionMessage = message;
        return message;
      }

      if (actionId === 'dismantle') {
        const recovery = useRecoveryStore();
        const success = await recovery.dismantle(buildingId).catch(() => false);
        this.lastActionMessage = recovery.message;
        if (success && this.activeBuildingId === buildingId) this.closeMachine();
        return recovery.message;
      }

      if (
        actionId === 'extract-water' &&
        blueprintId === EXTRACTOR &&
        this.isMachinePowered(buildingId, blueprintId)
      ) {
        const u = useUtilityStore();
        return (await u.extract(buildingId)) ? 'Extracted 1x Water into inventory.' : u.message;
      }
      if (def.onAction) {
        const context: MachineActionContext = {
          buildingId,
          blueprintId,
          definition: def,
          isEnabled: this.isMachineEnabled(buildingId),
          isPowered: this.isMachinePowered(buildingId, blueprintId),
          powerGrid: this.powerGridStats,
          grantItem: async (item: IInventoryItem): Promise<boolean> => {
            const inventoryStore = useInventoryStore();
            const playerStore = usePlayerStore();
            const playerId = playerStore.selfPlayerId || 'local_player';

            if (!inventoryStore.hasSpaceForItem(item)) {
              return false;
            }

            const accepted = await inventoryStore.addItem(playerId, item);
            return accepted === item.quantity;
          },
          togglePower: () => this.toggleMachineEnabled(buildingId),
          dismantle: async () => {
            const buildingStore = useBuildingStore();
            if (!(await buildingStore.removeBuilding(buildingId)))
              throw Error(buildingStore.placementError || 'Dismantling failed.');
            if (this.activeBuildingId === buildingId) this.closeMachine();
          },
        };

        const message = await def.onAction(actionId, context);
        this.lastActionMessage = message;
        return message;
      }

      const message = `Unknown action "${actionId}" for ${def.title}.`;
      this.lastActionMessage = message;
      return message;
    },
  },
});

export function routeIrrigation(
  lines: readonly SiteLine[],
  grid: number,
  siteEfficiency?: ReadonlyMap<string, number>,
  colony = new ColonyDraft({ ...useColonyStore().data, disabled: useMachineStore().disabledBuildingIds }),
  production = useProductionStore().data
) {
  const d = colony.data;
  const sites = useBuildingStore().placedBuildings;
  const outlets = new Set<string>();
  for (const id of Object.keys(production.soy ?? {}))
    if (gardenOutlet(production, sites, id)?.food) outlets.add(id);
  return routeWater(
    sites,
    d.disabled,
    grid,
    d.spent,
    d.stored,
    d.upgrades.includes('pumping') ? 1.25 : 1,
    planPantry(sites, d, grid, production.biology, production.soy)
      .remaining,
    d.inlets,
    colony.waterContext(),
    pendingWater(production)
      .filter((x) => x.status === 'pending' && !d.waterReceipts[x.id])
      .reduce(
        (held, x) => {
          held[x.tankId] = (held[x.tankId] ?? 0) + x.litres;
          return held;
        },
        {} as Record<string, number>
      ),
    colony.activeCore === 'Nursery' ? 2.5 : 2,
    lines,
    siteEfficiency,
    production.soy ? (id) => soyDemand(production, id) : undefined,
    (id) => outlets.has(id)
  );
}
