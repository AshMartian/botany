import { useSupplyStore } from './supplyStore';
import { worldPosition, type WorldPoint } from '@/models/machines/Spatial';
import { duration } from '@/models/machines/SupplyRunway';
import { defineStore } from 'pinia';
import type { PlanningMode } from '@/models/machines/Progression';
import { useBuildingStore } from './buildingStore';
import { useColonyStore, readiness } from './colonyStore';
import { useMachineStore } from './machineStore';
import { useProductionStore } from './productionStore';
import { stockSize } from '@/models/machines/Production';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';

const KEY = 'terraform-objectives-v1';
export interface QuestObjective {
  id: string;
  title: string;
  detail: string;
  complete: boolean;
  optional?: boolean;
  chapter?: 'deep-resources';
  recipeId?: string;
  fundingMode?: PlanningMode;
  blueprintId?: string;
  inspectId?: string;
  waypoint?: WorldPoint;
}
function restore(): string[] {
  try {
    const ids = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
/** Warn about missing service infrastructure, not a healthy rover awaiting its normal charge threshold. */
function roverNeedsDepot(): boolean {
  const sites = useBuildingStore().placedBuildings,
    machines = useMachineStore(),
    units = useProductionStore().data.units;
  const origin = useColonyStore().waterContext().engineOrigin;
  const pads = sites.filter(
    (s) =>
      s.blueprintId === 'rover_pad_01' &&
      machines.isMachineEnabled(s.id) &&
      machines.powerGridStats.efficiency > 0
  );
  return sites.some(
    (s) =>
      s.blueprintId === 'hauler_01' &&
      (units[s.id]?.energyWh ?? 200) < 100 &&
      !pads.some((p) => {
        const a = worldPosition(s, origin),
          b = worldPosition(p, origin);
        return Math.hypot(a.x - b.x, a.z - b.z) <= 80;
      })
  );
}
export const useQuestStore = defineStore('quests', {
  state: () => ({ completed: restore() }),
  getters: {
    objectives(): QuestObjective[] {
      const buildings = useBuildingStore(),
        machines = useMachineStore(),
        colony = useColonyStore(),
        production = useProductionStore();
      const sites = buildings.placedBuildings,
        data = colony.data,
        units = production.data.units;
      const has = (id: string) => sites.some((s) => s.blueprintId === id);
      const first = (id: string) => sites.find((s) => s.blueprintId === id)?.id;
      const tankLitres = sites.reduce(
        (n, site) =>
          n +
          (site.blueprintId === 'water_tank_01' && !data.disabled[site.id]
            ? (data.stored[site.id] ?? 0)
            : 0),
        0
      );
      const support = readiness(
        sites,
        data.disabled,
        data.stored,
        data.food,
        machines.powerGridStats.efficiency,
        production.data.biology
      );
      const generation = machines.powerGridStats.totalGenerationKw;
      const rows: QuestObjective[] = [
        {
          id: 'gather',
          title: 'Gather your first feedstock',
          detail:
            'Aim a few metres ahead at ordinary ground and collect 3 regolith with F (or the touch interaction). Gather loose material by hand. Craft a Survey Shovel to shape the ground.',
          complete: buildings.getResourceCount('Regolith') >= 3 || has('replicator_01'),
        },
        {
          id: 'replicator',
          title: 'Deploy Terr-B',
          detail:
            'Build a Replicator for 3 regolith. Its internal RTG powers your first batches before you have a grid.',
          blueprintId: 'replicator_01',
          complete: has('replicator_01'),
        },
        {
          id: 'ice-access',
          title: 'Secure water from real ice',
          detail:
            'Refine 6 Iron Ore into 3 Iron and collect 2 Regolith for a Water Extractor. Survey with V and place it over an undepleted ice lens. Connect power for pumping or its 1 L canister. The 8 kW extractor is a real finite water source; pause Terr-C and unused machines if generation is tight. Alternatively melt harvested Water Ice in Terr-B. Ordinary dry regolith cannot supply water.',
          blueprintId: 'water_extractor_01',
          inspectId: first('water_extractor_01'),
          complete:
            buildings.getResourceCount('Water') > 0 ||
            tankLitres > 0 ||
            Object.values(data.spent).some((q) => q > 0),
        },
        {
          id: 'field-tools',
          title: 'Prepare for ore prospecting',
          detail:
            'Use Terr-B’s Assemble Field Auger recipe: 3 Iron, 1 Wire and 2 Regolith. Collect loose Iron and make Wire; the mechanical attachment uses Terr-A’s existing controller and needs no Silicon or Water. Survey and recover ore for the first solar array. An already powered Terr-C or recovered ore also supplies this route.',
          recipeId: 'assemble_field_auger',
          fundingMode: 'field-bootstrap',
          inspectId: first('replicator_01'),
          complete:
            buildings.getResourceCount('Field Auger') > 0 ||
            sites.some(
              (site) =>
                site.blueprintId === 'excavator_01' &&
                machines.isMachinePowered(site.id, site.blueprintId)
            ) ||
            Object.values(units).some(
              (u) => (u.stock.iron_ore ?? 0) + (u.stock.silica_ore ?? 0) > 0
            ) ||
            Object.values(production.data.ore?.deposits ?? {}).some((d) => d.spent > 0),
        },
        {
          id: 'power',
          title: 'Fund the power grid',
          detail:
            'Recover Iron Ore and Silica Ore with the Field Auger, refine them in Terr-B, then make components for a Solar Array. Two ore make one refined material without water. Wet regolith recovery is an expensive fallback. The first array covers Terr-B and one Terr-C.',
          blueprintId: 'solar_array_01',
          complete: generation > 0,
        },
        {
          id: 'excavation',
          title: 'Automate resource collection',
          detail:
            'Build and power Terr-C. Assign a surveyed ore vein for raw metals, or quarry finite regolith for construction aggregate and backup recovery. Collect or haul its output; a placed model alone does not complete this goal.',
          blueprintId: 'excavator_01',
          inspectId: first('excavator_01'),
          complete:
            sites.some(
              (s) =>
                s.blueprintId === 'excavator_01' &&
                ((units[s.id]?.stock.regolith ?? 0) +
                  (units[s.id]?.stock.iron_ore ?? 0) +
                  (units[s.id]?.stock.silica_ore ?? 0) >
                  0 ||
                  Object.values(units[s.id]?.produced ?? {}).some((q) => q > 0))
            ) || Object.values(production.data.groundSpent).some((q) => q > 0),
        },
        {
          id: 'storage',
          title: first('storage_depot_01')
            ? 'Load four items into base storage'
            : 'Establish a base storage zone',
          detail: `Build a Storage Zone on clear ground outside Terr-C’s work area, then load at least 4 items. Construction uses enabled Storage Zones within ${STORAGE_ACCESS_RADIUS} m directly; crafting still stages inputs. Item storage is separate from water tanks. Collect other buffers through their console or route them with Terr-D.`,
          blueprintId: 'storage_depot_01',
          inspectId: first('storage_depot_01'),
          complete: sites.some(
            (s) => s.blueprintId === 'storage_depot_01' && stockSize(units[s.id]?.stock ?? {}) >= 4
          ),
        },
        {
          id: 'processing',
          title: 'Run your first automatic batch',
          detail:
            'Inspect Terr-B, load 2 Iron Ore or 2 Silica Ore and save a one-batch refining order. Observe 1 Iron or Silicon after 20 powered seconds. Wet regolith recovery instead consumes 15 Regolith and 1 L Water per output. Collect the result or route it to storage.',
          inspectId: first('replicator_01'),
          complete: ['refine_iron_ore', 'refine_silica_ore', 'refine_iron', 'refine_silicon'].some(
            (id) => (production.data.completed[id] ?? 0) > 0
          ),
        },
        {
          id: 'logistics',
          title: 'Connect the resource pipeline',
          detail:
            'Build Terr-D on open ground and set pickup, delivery and resource. Keep dock approaches clear. Its battery supplies 2 kW traction. Build Terr-H charging (5 kW) before the battery runs low; expand generation as needed. Deliver 4 items. Use more rovers for additional legs. A full collector pauses safely; if long routes keep it full, stage storage closer to the outpost.',
          blueprintId: 'hauler_01',
          inspectId: first('hauler_01'),
          complete: production.data.hauled >= 4,
        },
        {
          id: 'water',
          title: 'Bank a water reserve',
          detail:
            'Use V to survey an undepleted ice lens. Build a powered extractor and connect a tank within 18 m (junctions extend the line). Store at least 2 L.',
          blueprintId: has('water_extractor_01') ? 'water_tank_01' : 'water_extractor_01',
          complete: tankLitres >= 2,
        },
        {
          id: 'food',
          title: 'Grow the first ration',
          detail:
            'Add power and an irrigated Hydroponic Garden. Observe at least one food ration in the colony pantry. It uses 1 L/min and 4 kW. The tank console can bottle utility water for construction; keep a drinking reserve for arrivals.',
          blueprintId: 'hydroponics_01',
          inspectId: first('hydroponics_01'),
          complete: data.food >= 1,
        },
        {
          id: 'services',
          title: 'Prepare for a resident',
          detail:
            'Provide a habitat, recreation dome, jobs and enabled landing pad. Cover the live power demand and reserve 2 L water plus 1 ration for the first resident.',
          blueprintId: !has('habitat_dome_01')
            ? 'habitat_dome_01'
            : !has('commons_01')
              ? 'commons_01'
              : 'landing_pad_01',
          complete: support.capacity >= 1 || data.settlers > 0,
        },
        {
          id: 'arrival',
          title: 'Welcome the first resident',
          detail:
            'Keep arrival readiness above your resident count for 30 simulation seconds. Monitor food, water and power; finite deposits eventually need a new collection site.',
          inspectId: first('landing_pad_01'),
          complete: data.settlers > 0,
        },
        {
          id: 'service',
          title: 'Keep haulers charged',
          detail:
            'Build and power a Terr-H Service Depot (5 kW). Rovers return automatically at 25% battery. Add generation if needed; load manufactured Maintenance Kits for automatic repairs.',
          blueprintId: !has('rover_pad_01')
            ? 'rover_pad_01'
            : generation < machines.powerGridStats.totalDemandKw
              ? 'solar_array_01'
              : 'rover_pad_01',
          inspectId:
            has('rover_pad_01') && generation >= machines.powerGridStats.totalDemandKw
              ? first('rover_pad_01')
              : undefined,
          complete: Object.values(units).some((u) => (u.chargedWh ?? 0) > 0),
          optional: true,
        },
        {
          id: 'utility-refill',
          title: 'Refill utilities from item water',
          optional: true,
          detail:
            'Optional: melt real Water Ice in Terr-B or bottle extracted subsurface water, then refill a tank through its console at one item per litre. A paid, applied refill completes this lesson; pending or refunded transfers do not.',
          blueprintId: 'water_tank_01',
          inspectId: first('water_tank_01'),
          complete: Object.values(production.data.waterCredits ?? {}).some(
            (credit) => credit.status === 'applied' || !!data.waterReceipts[credit.id]
          ),
        },
        {
          id: 'paid-trade',
          title: 'Complete a funded orbital shipment',
          optional: true,
          detail:
            'Optional: load exports into a Storage Zone within 80 m of a powered landing pad and configure paid barter. Each 60-powered-second flight consumes fresh exports. Deliver or recover imports once; cancelling exports does not complete this lesson.',
          blueprintId: 'landing_pad_01',
          inspectId: first('landing_pad_01'),
          complete: Object.values(production.data.trades ?? {}).some(
            (order) => order.completed > 0
          ),
        },
        {
          id: 'service-parts',
          title: 'Automate maintenance parts',
          optional: true,
          detail:
            'Optional: order Maintenance Kits in Terr-B: 2 Iron + 1 Wire makes one kit after 20 powered seconds. Observe a completed automatic batch, then use Terr-D to load kits into Terr-H for funded repairs.',
          blueprintId: 'replicator_01',
          inspectId: first('replicator_01'),
          complete: (production.data.completed.craft_maintenance_kit ?? 0) > 0,
        },
        {
          id: 'recycling',
          title: 'Complete safe dismantling and recovery',
          optional: true,
          detail:
            'Optional: empty a spare structure, then dismantle it from its console. Collect its recovery cache within 8 m. Half of recorded paid materials is returned, rounded down; older unrecorded structures grant no parts. Pending reservations must be completed or cancelled.',
          complete: Object.values(production.data.recovery ?? {}).some(
            (claim) => claim.phase === 'claimed'
          ),
        },
        {
          id: 'foundation',
          title: 'Build on a level deck',
          detail:
            'Optional: place a Terrain Leveler Pad. Smaller modules snap to its deck; remove its modules before dismantling it.',
          blueprintId: 'terrain_pad_01',
          complete: has('terrain_pad_01'),
          optional: true,
        },
        {
          id: 'biology',
          title: 'Establish pioneer moss',
          detail:
            'Optional: deliver 2 L through a powered Moss Seeder. Mature growth earns XP once and opens field upgrades.',
          blueprintId: 'moss_seeder_01',
          complete: data.green,
          optional: true,
        },
        {
          id: 'ore-survey',
          title: 'Survey underground ore',
          detail:
            'Open Terr-A’s ore survey and scan loaded ground within 48 m. Mark a known vein. Iron Ore and Silica Ore are the preferred metal sources; discoveries and depletion persist.',
          chapter: 'deep-resources',
          inspectId: 'terr_a',
          complete: Object.keys(production.data.ore?.deposits ?? {}).length > 0,
        },
        {
          id: 'ore-extraction',
          title: 'Recover raw underground ore',
          detail:
            'Recover a raw ore unit with a crafted Field Auger, or power Terr-C and assign a known vein. Place Terr-C 6–24 m beside the surface marker, with the vein within 24 m vertically. A cut without a recovered raw unit does not complete this step.',
          chapter: 'deep-resources',
          inspectId: first('excavator_01') ?? 'terr_a',
          complete:
            Object.values(units).some(
              (unit) => (unit.produced?.iron_ore ?? 0) + (unit.produced?.silica_ore ?? 0) > 0
            ) ||
            Object.values(production.data.ore?.deposits ?? {}).some((deposit) => deposit.spent > 0),
        },
        {
          id: 'ore-logistics',
          title: 'Haul four raw ore units to storage',
          detail:
            'Optional: configure Terr-D from the ore collector to a Storage Zone, selecting Iron Ore or Silica Ore. Four raw ore units actually unloaded into storage complete this step. Keep charging available and leave space in the destination.',
          chapter: 'deep-resources',
          optional: true,
          blueprintId: 'hauler_01',
          inspectId: first('hauler_01'),
          complete:
            (production.data.ore?.delivered.iron_ore ?? 0) +
              (production.data.ore?.delivered.silica_ore ?? 0) >=
            4,
        },
        {
          id: 'ore-refining',
          title: 'Refine both ore types',
          detail:
            'Optional: move raw ore from storage into Terr-B and complete both automatic recipes. Two Iron Ore make one Iron; two Silica Ore make one Silicon. Each batch takes 20 powered seconds. Wet regolith recipes are low-yield backups and consume scarce water; prefer surveyed ore for expansion.',
          chapter: 'deep-resources',
          optional: true,
          blueprintId: 'replicator_01',
          inspectId: first('replicator_01'),
          complete:
            (production.data.completed.refine_iron_ore ?? 0) > 0 &&
            (production.data.completed.refine_silica_ore ?? 0) > 0,
        },
        {
          id: 'atmospheric-oxygen',
          title: 'Make oxygen from the atmosphere',
          detail:
            'Build a MOXIE Oxygen Plant and supply 8 kW. Each 60 powered seconds produces one Oxygen canister unit without water. Route the gas to storage; CO exhaust is vented and recorded. A placed model alone is not production.',
          optional: true,
          blueprintId: 'moxie_01',
          inspectId: first('moxie_01'),
          complete: sites.some(
            (site) =>
              site.blueprintId === 'moxie_01' && (units[site.id]?.atmosphere?.cycles ?? 0) > 0
          ),
        },
        {
          id: 'atmospheric-methane',
          title: 'Produce methane and oxygen together',
          detail:
            'Power a Sabatier Methane Plant with 18 kW and deliver Water canisters. Every 60 powered seconds consumes 2 L net and atmospheric CO₂ to make one Methane plus two Oxygen units. Two litres are recycled internally, not exported. Leave room for both gases and pause if water reserves are low.',
          optional: true,
          blueprintId: 'sabatier_01',
          inspectId: first('sabatier_01'),
          complete: sites.some(
            (site) =>
              site.blueprintId === 'sabatier_01' && (units[site.id]?.atmosphere?.cycles ?? 0) > 0
          ),
        },
        {
          id: 'polar',
          title: 'Automate a polar outpost',
          detail:
            'Optional: place Terr-E on exposed polar stock. It harvests frozen CO₂ first, then water ice. Use Terr-B to melt ice or improve wafer recovery with coolant.',
          blueprintId: 'polar_harvester_01',
          inspectId: first('polar_harvester_01'),
          complete: sites.some(
            (s) =>
              s.blueprintId === 'polar_harvester_01' &&
              ((units[s.id]?.stock.water_ice ?? 0) > 0 || (units[s.id]?.stock.frozen_co2 ?? 0) > 0)
          ),
          optional: true,
        },
      ];
      for (const { source, point } of useSupplyStore().replacements) {
        const replacement = useSupplyStore().sources.some((candidate) => {
          if (
            candidate.id === source.id ||
            candidate.blueprintId !== source.blueprintId ||
            candidate.kind !== source.kind ||
            candidate.key === source.key ||
            !candidate.active ||
            candidate.left <= 0 ||
            Math.hypot(
              candidate.position.x - source.position.x,
              candidate.position.z - source.position.z
            ) > 120
          )
            return false;
          if (candidate.blueprintId === 'water_extractor_01')
            return (data.waterProduced[candidate.id] ?? 0) > 0;
          const item =
            candidate.blueprintId === 'excavator_01'
              ? candidate.oreDepositId
                ? production.data.ore?.deposits[candidate.oreDepositId]?.itemId
                : 'regolith'
              : candidate.kind === 'Frozen CO₂'
                ? 'frozen_co2'
                : 'water_ice';
          return !!item && (units[candidate.id]?.produced?.[item] ?? 0) > 0;
        });
        rows.push({
          id: 'replace:' + source.key,
          title: 'Renew ' + source.kind + ' supply',
          detail: `${source.left.toFixed(1)} remaining · ${duration(source.seconds)} at full extraction.${point ? ` Suggested site: ${point.left.toFixed(1)} ${source.kind === 'Buried water' ? 'L' : 'units'} · ${duration(point.seconds)} at full extraction · ${Math.round(point.distance)} m away.${point.preferred ? '' : ' Limited nearby reserve; survey for a stronger source if practical.'}` : ''} Build in a fresh cell, reconnect utilities or update the rover route, then observe new output. Pause the old collector if generation cannot cover both sites.`,
          blueprintId: source.blueprintId,
          waypoint: point,
          complete: replacement,
          optional: true,
        });
      }
      const coreOrder = [
        'gather',
        'replicator',
        'field-tools',
        'ore-survey',
        'ore-extraction',
        'power',
        'ice-access',
        'excavation',
        'storage',
        'processing',
        'logistics',
        'water',
        'food',
        'services',
        'arrival',
      ];
      const rank = (id: string) => {
        const index = coreOrder.indexOf(id);
        return index < 0 ? Infinity : index;
      };
      rows.sort((a, b) => rank(a.id) - rank(b.id));
      return rows.map((row) => ({
        ...row,
        complete: row.complete || this.completed.includes(row.id),
      }));
    },
    next(): QuestObjective | undefined {
      const rows = this.objectives;
      const colony = useColonyStore();
      if (colony.data.shortage.active) {
        const reasons = colony.data.shortageReasons;
        const water = reasons.includes('Drinking water'),
          food = reasons.includes('Food');
        if (water || food) {
          const replacement =
            water &&
            rows.find(
              (row) =>
                row.id.startsWith('replace:') &&
                !row.complete &&
                (row.blueprintId === 'water_extractor_01' ||
                  (row.blueprintId === 'polar_harvester_01' &&
                    row.title === 'Renew Water ice supply'))
            );
          if (replacement) return replacement;
          const recovery = rows.find((row) => row.id === (water ? 'water' : 'food'));
          if (recovery)
            return {
              ...recovery,
              complete: false,
              title: water ? 'Restore drinking water' : 'Restore food supply',
            };
        }
      }
      const urgent = rows.find((row) => row.id === 'service' && !row.complete);
      if (urgent && roverNeedsDepot()) return urgent;
      return (
        rows.find((row) => !row.optional && !row.complete) ??
        rows.find((row) => row.id.startsWith('replace:') && !row.complete)
      );
    },
    warnings(): string[] {
      const machines = useMachineStore(),
        production = useProductionStore();
      const warnings: string[] = [];
      const grid = machines.powerGridStats;
      if (grid.totalDemandKw > grid.totalGenerationKw && grid.consumerCount > 1)
        warnings.push(
          `Grid shortfall: ${Math.max(0, grid.totalDemandKw - grid.totalGenerationKw).toFixed(1)} kW. Build generation or pause a consumer.`
        );
      for (const source of useSupplyStore().sources.filter((s) => s.critical)) {
        if (this.objectives.find((row) => row.id === 'replace:' + source.key)?.complete) continue;
        warnings.push(
          `${source.kind}${source.active ? '' : ' (paused source)'}: ${source.left.toFixed(1)} remaining (${duration(source.seconds)} at full extraction). Prepare a replacement outpost before depletion.`
        );
      }
      if (roverNeedsDepot())
        warnings.push(
          'Rover battery low. Build and power a Service Depot with a clear approach, or fit a paid Power Core battery.'
        );
      if (Object.values(production.data.units).some((u) => (u.condition ?? 100) < 25))
        warnings.push(
          'Worn machines run at reduced output. Manufacture Maintenance Kits and load Terr-H or repair from the console.'
        );
      const c = useColonyStore();
      if (c.data.shortage.active)
        warnings.push(
          `${c.data.shortageReasons.join(' · ')} unavailable. Evacuation in ${duration(c.data.shortage.remaining)}; restore essential services.`
        );
      const reserves = useSupplyStore().reserves;
      if (
        c.data.settlers &&
        ((reserves.waterSeconds ?? Infinity) < 300 || (reserves.foodSeconds ?? Infinity) < 300)
      )
        warnings.push(
          'Stored food or drinking-water reserves cover less than five minutes without supply. Restore pumping or food production.'
        );
      if (!production.ready && production.message) warnings.push(production.message);
      return warnings;
    },
  },
  actions: {
    remember() {
      const completed = [
        ...new Set([
          ...this.completed,
          ...this.objectives.filter((row) => row.complete).map((row) => row.id),
        ]),
      ];
      if (completed.length === this.completed.length) return;
      this.completed = completed;
      try {
        localStorage.setItem(KEY, JSON.stringify(completed));
      } catch {
        /* Presentation checkpoints do not block gameplay. */
      }
    },
    openTarget(objective: QuestObjective) {
      const buildings = useBuildingStore();
      if (buildings.isPlacementPending) return;
      if (buildings.worldBuild) buildings.exitWorldBuild();
      if (objective.inspectId === 'terr_a') {
        buildings.exitBuildMode();
        useMachineStore().openMachine('terr_a', 'terr_a');
      } else if (
        objective.inspectId &&
        buildings.placedBuildings.some((site) => site.id === objective.inspectId)
      ) {
        const site = buildings.placedBuildings.find((site) => site.id === objective.inspectId)!;
        buildings.exitBuildMode();
        useMachineStore().openMachine(site.id, site.blueprintId);
      } else if (objective.blueprintId) {
        buildings.cancelPlacement();
        buildings.openConstruction(objective.blueprintId);
      }
      document.exitPointerLock?.();
    },
  },
});
