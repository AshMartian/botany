import { pendingWater } from '@/models/machines/UtilityTransfers';
import { savedRecord, saveRecord, updateRecord } from '@/services/GameRecords';
import { SOY_SECONDS } from '@/models/biology/Soy';
import { FARM } from '@/models/machines/Irrigation';
import { useTerraUiStore } from './terraUiStore';
import { useMaterialStore } from './materialStore';
import { activeOrder } from '@/models/QuestProgress';
import { borerObjectives } from './borerObjectives';
import { nightPower } from './nightPower';
import { livingObjectives } from './livingObjectives';
import { useInventoryStore } from './inventoryStore';
import { useStarshipStore } from './starshipStore';
import { activeOreFrame, oreGeographicPoint } from '@/models/terrain/OreCoordinates';
import { requestMachineSection } from '@/views/gui/hubNavigation';
import { AIR, OPEN_SKY_AWARD, airAt, atClimateTarget } from '@/models/scene/Climate';
import { PLANET_INDUSTRY, industryPurpose } from '@/models/machines/PlanetIndustry';
import { orderFor } from '@/models/machines/QuarryOrders';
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
import { questOrders } from './questOrders';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';

const KEY = 'terraform-objectives-v1';
export interface QuestObjective {
  id: string;
  title: string;
  detail: string;
  complete: boolean;
  optional?: boolean;
  chapter?: 'deep-resources' | 'tunnel-boring';
  recipeId?: string;
  orderRecipe?: string;
  recipeBatches?: number;
  fundingMode?: PlanningMode;
  blueprintId?: string;
  inspectId?: string;
  waypoint?: WorldPoint;
  progress?: [value: number, total: number, unit: string];
  section?: string;
  cue?: string;
}
function restore(key = KEY): string[] {
  try {
    const ids = savedRecord(key) ?? [];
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
  state: () => ({ completed: restore(), activated: restore(KEY + '-active'), storageArea: '' }),
  getters: {
    oreTargets() {
      const targets: Partial<Record<string, WorldPoint>> = {};
      const frame = activeOreFrame();
      for (const vein of Object.values(useProductionStore().data.ore?.deposits ?? {})) {
        if (vein.spent < vein.capacity && (vein.frame ?? 'raster') === frame)
          targets[vein.itemId] ??= oreGeographicPoint(vein);
      }
      return targets;
    },
    objectives(): QuestObjective[] {
      // The player's position lives in Babylon. Refresh stock when the set of reachable zones changes.
      void this.storageArea;
      const regolith = useMaterialStore().count('Regolith');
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
        useSupplyStore().food.admission,
        machines.powerGridStats.efficiency,
        production.data.biology
      );
      const generation = machines.powerGridStats.totalGenerationKw;
      const inventory = useInventoryStore();
      const vein = Object.values(this.oreTargets)[0];
      const pump = first('water_extractor_01');
      const garden =
        sites.find(
          (s) =>
            s.blueprintId === FARM && production.data.soy?.[s.id]?.planted && !data.disabled[s.id]
        )?.id ?? first(FARM);
      const tray = garden ? production.data.soy?.[garden] : undefined;
      const needsWater = !!(
        garden &&
        tray?.planted &&
        !machines.irrigation.get(garden)?.litresPerMinute
      );
      const tank = first('water_tank_01');
      const digger = first('excavator_01');
      const spare = machines.powerGridStats.netPowerKw;
      const scanner = inventory.items.some((i) => i.id === 'scanner');
      const powerShort = machines.powerGridStats.efficiency < 1;
      const living = livingObjectives();
      const arrived = data.settlers > 0 || data.nextResident > 1;
      const reserve = tankLitres >= 2 && support.food >= 1;
      const stored = Math.max(
        0,
        ...sites
          .filter((s) => s.blueprintId === 'storage_depot_01')
          .map((s) => stockSize(units[s.id]?.stock ?? {}))
      );
      const { orderTarget, orderDone } = questOrders(this.oreTargets);
      const rows: QuestObjective[] = [
        ...(useStarshipStore().craterAchievement
          ? [
              {
                id: 'pioneer-crater',
                title: 'Made a mark on Mars',
                detail: 'Create a new impact crater.',
                optional: true,
                complete: true,
              },
            ]
          : []),
        {
          id: 'starter-shovel',
          title: 'Craft your first shovel',
          progress: [Math.min(2, buildings.getResourceCount('Iron')), 2, 'Iron'],
          detail:
            'Mine an Iron rock or pick up loose Iron. Craft a Survey Shovel for 2 Iron, then choose Inventory → Survey Shovel → Wield.',
          recipeId: 'craft_shovel',
          fundingMode: 'field-bootstrap',
          complete:
            this.completed.includes('gather') ||
            has('replicator_01') ||
            inventory.items.some((i) => i.quantity > 0 && (i.id === 'shovel' || i.id === 'auger')),
        },
        {
          id: 'gather',
          title: 'Gather your first feedstock',
          progress: [Math.min(3, regolith), 3, 'Regolith'],
          detail:
            'Aim near your feet until Dig appears. Hold Interact to gather 3 Regolith. Turn to fresh ground when the hole gets too deep.',
          complete: regolith >= 3 || has('replicator_01'),
        },
        {
          id: 'replicator',
          title: 'Deploy Terr-B',
          detail:
            'Open the build menu, tap clear ground, then choose Build. The Replicator costs 3 Regolith and has its own starter power.',
          blueprintId: 'replicator_01',
          complete: has('replicator_01'),
        },
        {
          id: 'first-wire',
          title: 'Craft your first Wire',
          detail:
            'Mine Iron rocks or collect loose Iron. In Craft, turn 2 Iron into 3 Wire. Keep one Wire for each tool.',
          recipeId: 'craft_wire',
          fundingMode: 'field-bootstrap',
          complete:
            useMaterialStore().count('Wire') > 0 ||
            scanner ||
            buildings.getResourceCount('Field Auger') > 0 ||
            this.completed.includes('field-tools') ||
            !!production.data.completed.craft_wire,
        },
        {
          id: 'refinery',
          title: 'Build a Refinery',
          detail:
            'Dig 5 Regolith and place the Refinery near Terr-B. It has starter power. Choose Aluminium to turn 8 Regolith into one Aluminium for wind parts. The Replicator makes the parts.',
          blueprintId: 'refinery_01',
          complete: has('refinery_01'),
        },
        {
          id: 'ice-access',
          title: 'Place a Water Extractor',
          detail:
            'Choose a blue ice patch near your base. Check the litres in the preview and leave room for a tank within 18 m.',
          blueprintId: 'water_extractor_01',
          inspectId: pump,
          complete: !!pump || tankLitres > 0 || Object.values(data.spent).some((q) => q > 0),
        },
        {
          id: 'field-tools',
          title: 'Upgrade to the Field Auger',
          detail:
            'Keep using the shovel and collecting loose Iron to reach colony level 3. Then assemble a Field Auger at Terr-B: 8 Iron, 3 Wire and 8 Regolith. It opens deep veins and tunnels; keep the shovel for precise surface work.',
          recipeId: 'assemble_field_auger',
          fundingMode: 'field-bootstrap',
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
          title: 'Build your first wind generator',
          detail:
            'Build in a windy pass. Run Auto → Aluminium at the Refinery for turbine parts and Lithium. Craft Rotor Blades, Wire and an Alternator at Terr-B.',
          blueprintId: 'wind_turbine_01',
          fundingMode: 'field-bootstrap',
          complete:
            generation > 0 ||
            sites.some((s) => s.blueprintId === 'wind_turbine_01' && !data.disabled[s.id]),
        },
        nightPower(this.completed.includes('night-power')),
        {
          id: 'excavation',
          title: digger ? 'Start the first excavation' : 'Build a Terr-C Excavator',
          detail: digger
            ? 'Choose Iron Ore, Silica Ore or Regolith in Operate. Terr-C switches to the next reachable vein of that ore automatically. Keep it powered until the first load reaches its buffer.'
            : vein
              ? 'Mark a vein. Place Terr-C 6–24 m from the marker and leave room for a rover. It needs 6 kW.'
              : 'Place Terr-C on clear ground for a Regolith quarry, or scan for a new ore vein first. It needs 6 kW.',
          waypoint: digger ? undefined : vein,
          blueprintId: 'excavator_01',
          inspectId: digger,
          complete:
            sites.some(
              (s) =>
                s.blueprintId === 'excavator_01' &&
                Object.values(units[s.id]?.produced ?? {}).some((q) => q > 0)
            ) || Object.values(production.data.groundSpent).some((q) => q > 0),
        },
        {
          id: 'storage',
          title: first('storage_depot_01')
            ? 'Load four items into base storage'
            : 'Establish a base storage zone',
          detail: first('storage_depot_01')
            ? 'Select a stack in your pack and deposit 4 items. Stored supplies can fund nearby builds.'
            : `Place a Storage Zone on clear ground. Builds within ${STORAGE_ACCESS_RADIUS} m can draw from it.`,
          blueprintId: 'storage_depot_01',
          inspectId: first('storage_depot_01'),
          progress: [Math.min(4, stored), 4, 'items'],
          complete: stored >= 4,
        },
        {
          id: 'processing',
          title: 'Run your first refining batch',
          detail: first('refinery_01')
            ? 'Choose Iron or Silicon at the Refinery and load 2 matching ore. Take the output after 20 powered seconds.'
            : 'Build a Refinery. Choose Iron or Silicon, then load 2 matching ore.',
          blueprintId: 'refinery_01',
          ...orderTarget('processing'),
          complete: orderDone('processing'),
        },
        {
          id: 'logistics',
          title: 'Connect the resource pipeline',
          detail: first('hauler_01')
            ? 'Set route from Terr-C to Storage. Choose an item Terr-C has collected and keep both docks clear.'
            : 'Craft a Power Core, then build Terr-D near Terr-C and Storage. Leave both docks clear.',
          blueprintId: 'hauler_01',
          inspectId: first('hauler_01'),
          progress: [Math.min(4, production.data.hauled), 4, 'delivered'],
          complete: production.data.hauled >= 4,
        },
        {
          id: 'water',
          title:
            !pump && !tankLitres
              ? 'Place a Water Extractor'
              : !tank
                ? 'Build a Water Tank'
                : 'Store 2 L of water',
          detail:
            !pump && !tankLitres
              ? 'Place an extractor over blue ice near the tank. The pump needs 8 kW.'
              : !tank
                ? 'Place a tank within 18 m of the extractor. The hose connects automatically.'
                : 'Keep the pump and tank on. Check their link and ice supply if the level stays flat. At full power, 2 L takes 20 seconds.',
          blueprintId: !pump && !tankLitres ? 'water_extractor_01' : 'water_tank_01',
          inspectId: pump || tankLitres ? tank : undefined,
          section: 'utility-panel',
          progress: [Math.min(2, Math.floor(tankLitres * 10) / 10), 2, 'L'],
          complete: tankLitres >= 2,
        },
        {
          id: 'grid-reserve',
          title: 'Make room for the excavator',
          detail:
            'Add solar by day, wind for the night, or pause equipment to leave 6 kW free for Terr-C.',
          blueprintId: 'solar_array_01',
          progress: [Math.min(6, Math.max(0, Math.floor(spare * 10) / 10)), 6, 'kW free'],
          complete:
            this.completed.includes('excavation') ||
            (!!digger && spare >= 0 && machines.isMachinePowered(digger, 'excavator_01')) ||
            (spare >= 6 && (this.completed.includes('water') || tankLitres >= 2)),
        },
        {
          id: 'food',
          title: 'Grow the first ration',
          detail: !garden
            ? 'Build a garden within 18 m of water. Allow 2 kW in bright sun and 4 kW at night.'
            : data.disabled[garden]
              ? 'Resume the garden.'
              : !tray?.planted
                ? tray?.soil
                  ? 'Sow soy.'
                  : 'Load soil and sow soy.'
                : !machines.isMachinePowered(garden, FARM)
                  ? 'Supply up to 4 kW for water circulation and grow lights.'
                  : needsWater
                    ? 'Connect water within 18 m.'
                    : 'Soy growing · ' + Math.floor((100 * tray.progress) / SOY_SECONDS) + '%',
          blueprintId: FARM,
          inspectId: garden,
          section: needsWater && garden && !data.disabled[garden] ? 'irrigation' : 'soy-tray',
          complete: data.food >= 1,
        },
        {
          id: 'housing',
          title: 'Give residents a home',
          detail:
            'Place a Habitat Dome for four beds. Budget 10 kW for the dome and another 9 kW for recreation and landing.',
          blueprintId: 'habitat_dome_01',
          complete: support.homes > 0 || arrived,
        },
        {
          id: 'recreation',
          title: 'Provide recreation',
          detail: 'Build a Recreation Dome and keep it powered.',
          blueprintId: 'commons_01',
          complete: support.recreation > 0 || arrived,
        },
        {
          id: 'landing',
          title: 'Build an Earth Landing Pad',
          detail:
            'Place the pad on clear ground. Keep it enabled for arrivals. Cargo flights are separate.',
          blueprintId: 'landing_pad_01',
          complete:
            sites.some((s) => s.blueprintId === 'landing_pad_01' && !data.disabled[s.id]) ||
            arrived,
        },
        {
          id: 'services',
          title: 'Prepare for a resident',
          detail: powerShort
            ? 'Add generation or pause unused machines until the grid reaches full power.'
            : !reserve
              ? 'Bank 2 L of drinking water and 1 ration. Check the pump, tank and Hydroponic Garden.'
              : 'Enable the landing pad, housing, recreation and a workplace. Check capacity in Settlement.',
          blueprintId: powerShort ? 'solar_array_01' : undefined,
          inspectId: powerShort
            ? undefined
            : reserve
              ? 'terr_a'
              : tankLitres < 2
                ? tank
                : first('hydroponics_01'),
          section: reserve ? 'colony-ops' : tankLitres < 2 ? 'utility-panel' : 'irrigation',
          progress: [Math.min(1, support.capacity), 1, 'capacity'],
          complete: support.capacity >= 1 || arrived,
        },
        {
          id: 'arrival',
          title: 'Welcome the first resident',
          detail:
            'Keep capacity at one or higher for 30 simulation seconds. A resident will land and take a bed automatically.',
          inspectId: 'terr_a',
          section: 'colony-ops',
          progress: [data.arrival, 30, 'seconds'],
          complete: arrived,
        },
        ...living,
        {
          id: 'exchange-line',
          title: 'Automate an exchange membrane',
          detail:
            'In the recipe book, queue mineral fiber at a Replicator. Send two Fiber Rolls and a Silicon Wafer to an Assembly cell inside a powered Industrial Factory. A conveyor can keep the factory supplied.',
          optional: true,
          blueprintId: !has('industrial_factory_01')
            ? 'industrial_factory_01'
            : 'atmosphere_exchange_01',
          inspectId: first('industrial_factory_01'),
          complete: (production.data.completed.laminate_membrane ?? 0) > 0,
        },
        {
          id: 'exchange-network',
          title: 'Connect two living districts',
          detail:
            'Build an Atmospheric Exchange in each of two settlements at least 600 m apart. The Exchange console shows power, water, greenery and housing requirements. Maintain them for 60 seconds to earn 10 XP.',
          optional: true,
          blueprintId: 'atmosphere_exchange_01',
          inspectId: first('atmosphere_exchange_01'),
          complete: data.atmosphere.awards >= 1,
        },
        {
          id: 'oxygen-network',
          title: 'Grow a 1% oxygen reserve',
          detail:
            'Sustain a third district. Feed Glasshouse Forests from Soil Reclaimers and keep the grid powered. Open an Exchange to compare local air with the planet.',
          optional: true,
          blueprintId: 'atmosphere_exchange_01',
          inspectId: first('atmosphere_exchange_01'),
          complete: data.atmosphere.awards >= 2,
        },
        ...PLANET_INDUSTRY.map((station) => ({
          id: 'planet-' + station.id,
          title: 'Supply the ' + station.name,
          detail: station.pipeline + '. Connect a belt or hauler. ' + industryPurpose(station),
          optional: true,
          blueprintId: station.id,
          inspectId: first(station.id),
          complete:
            data.atmosphere.awards >= OPEN_SKY_AWARD ||
            sites.some(
              (site) =>
                site.blueprintId === station.id &&
                (production.data.planetCycles?.[site.id] ?? 0) > 0
            ),
        })),
        {
          id: 'oxygen-goal',
          title: 'Grow a 20% oxygen reserve',
          detail:
            'Keep three occupied districts supplied. Grow forests, moss and living domes around Exchanges. Imported air boosts growth but only oxygen made on Mars counts toward this reserve.',
          optional: true,
          blueprintId: 'atmosphere_exchange_01',
          inspectId: first('atmosphere_exchange_01'),
          complete: data.atmosphere.awards >= 3,
        },
        {
          id: 'planet-open-sky',
          title: 'Open sky · let residents go outside unsealed',
          detail: `Maintain breathable air across Mars and three occupied, sustained districts for ${AIR.stableSeconds} seconds. Check the Exchange for local gas pressures and temperature. Keep solar mirrors supplied after the award.`,
          optional: true,
          blueprintId: 'atmosphere_exchange_01',
          inspectId: first('atmosphere_exchange_01'),
          complete: data.atmosphere.awards >= OPEN_SKY_AWARD,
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
          complete:
            !!production.data.waterSummary?.applied ||
            pendingWater(production.data).some(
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
          ...orderTarget('service-parts'),
          complete: orderDone('service-parts'),
        },
        {
          id: 'recycling',
          title: 'Complete safe dismantling and recovery',
          optional: true,
          detail:
            'Optional: empty a spare structure, then dismantle it from its console. Collect its recovery cache within 8 m. Half of recorded paid materials is returned, rounded down; older unrecorded structures grant no parts. Pending reservations must be completed or cancelled.',
          complete: Object.values(production.data.recovery ?? {}).some(
            (claim) => !claim.kit && claim.phase === 'claimed'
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
            'Place a Moss Seeder within 18 m of a water source. Supply 4 kW and 2 L of water to earn 10 XP.',
          blueprintId: 'moss_seeder_01',
          inspectId: first('moss_seeder_01'),
          progress: [
            Math.max(
              0,
              ...sites
                .filter((s) => s.blueprintId === 'moss_seeder_01')
                .map((s) => Math.floor((s.irrigatedLitres ?? 0) * 10) / 10)
            ),
            2,
            'L',
          ],
          complete: data.green || !!production.data.biology?.research,
        },
        {
          id: 'ore-survey',
          title: !scanner
            ? 'Craft a Portable Scanner'
            : inventory.loadout.hand?.id === 'scanner'
              ? 'Scan for underground ore'
              : 'Equip the Portable Scanner',
          detail: !scanner
            ? 'After shovel work, craft Wire from loose Iron and a Portable Scanner at Terr-B. Survey before investing in the level-3 Field Auger.'
            : 'Equip the scanner in Terr-A. Return to the surface and use Interact on the ground. Stand still during the scan. Try another patch if no veins appear.',
          recipeId: !scanner ? 'craft_scanner' : undefined,
          fundingMode: 'field-bootstrap',
          section: 'ore-survey-panel',
          cue: inventory.loadout.hand?.id === 'scanner' ? undefined : 'scanner',
          chapter: 'deep-resources',
          inspectId: inventory.loadout.hand?.id === 'scanner' ? undefined : 'terr_a',
          complete: Object.keys(production.data.ore?.deposits ?? {}).length > 0,
        },
        {
          id: 'ore-extraction',
          waypoint: vein,
          title: 'Recover raw underground ore',
          detail:
            'Mark a vein in the survey. Equip the Field Auger in Hand and dig toward the marker until ore enters your pack. Find both Iron Ore and Silica Ore for solar power.',
          chapter: 'deep-resources',
          inspectId: first('excavator_01') ?? 'terr_a',
          section: first('excavator_01') ? 'excavator-work-panel' : 'ore-survey-panel',
          cue: first('excavator_01') ? 'dig' : 'mark-ore',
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
            'At a Refinery, turn 2 Iron Ore into Iron and 2 Silica Ore into Silicon. Disable the wet fallback to save water. Only ore batches count here.',
          chapter: 'deep-resources',
          optional: true,
          blueprintId: 'refinery_01',
          ...orderTarget('ore-refining'),
          complete: orderDone('ore-refining'),
        },
        ...borerObjectives(sites, production.data, colony.level),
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
        const quarry =
          source.blueprintId === 'excavator_01' &&
          units[source.id]?.excavationPlan?.mode !== 'tunnel';
        const order = orderFor(production.data, source.id);
        const quarryDetail =
          order?.hold ||
          (order?.budget
            ? 'Automatic replacement is armed. Keep the Service Depot powered and reserve supplies in Storage.'
            : order?.candidate
              ? 'Review the site and approve the new Terr-C after the last pickup.'
              : order
                ? 'The scout is checking fresh ground and delivery routes.'
                : 'Open Quarry replacement to scout for a new Terr-C and keep your delivery route. You can also build and reconnect manually.');
        rows.push({
          id: 'replace:' + source.key,
          inspectId: quarry ? source.id : undefined,
          title: 'Renew ' + source.kind + ' supply',
          detail: `${source.left.toFixed(1)} remaining · ${duration(source.seconds)} at full extraction.${point ? ` Suggested site: ${point.left.toFixed(1)} ${source.kind === 'Buried water' ? 'L' : 'units'} · ${duration(point.seconds)} at full extraction · ${Math.round(point.distance)} m away.${point.preferred ? '' : ' Limited nearby reserve; survey for a stronger source if practical.'}` : ''} ${quarry ? quarryDetail : 'Build in a fresh cell, reconnect utilities or update the rover route, then observe new output. Pause the old collector if generation cannot cover both sites.'}`,
          blueprintId: source.blueprintId,
          waypoint: point,
          complete: !order && replacement,
          optional: true,
        });
      }
      // Keep the lesson and reward in the main path for every colony. If a
      // save has already advanced past it, don't displace the current task.
      const catchUp =
        this.completed.includes('ore-survey') || this.completed.includes('field-tools') || arrived;
      const coreOrder = [
        'starter-shovel',
        'gather',
        'replicator',
        'first-wire',
        'refinery',
        'power',
        ...(!catchUp ? ['night-power'] : []),
        'ore-survey',
        'field-tools',
        'ore-extraction',
        'processing',
        'ice-access',
        'water',
        'storage',
        'grid-reserve',
        'excavation',
        'logistics',
        'food',
        'housing',
        'recreation',
        'landing',
        'services',
        'arrival',
        'biology',
        ...living.map((row) => row.id),
        ...(catchUp ? ['night-power'] : []),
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
      const next = rows.find((row) => !row.optional && !row.complete);
      // Checkpoints survive spending, but the action must stay possible if a
      // player spends a sample elsewhere or loses a facility after a checkpoint.
      if (next) {
        const live = livingObjectives();
        const step = live.findIndex((row) => row.id === next.id);
        if (step >= 0) {
          if (!colony.data.settlers && colony.data.nextResident > 1) {
            const services = rows.find((row) => row.id === 'services');
            const recovery =
              services?.progress?.[0] === 0 ? services : rows.find((row) => row.id === 'arrival');
            if (recovery) return { ...recovery, complete: false, title: 'Bring residents back' };
          }
          const previous = live.slice(0, step).find((row) => !row.complete);
          if (previous) return previous;
          if (!next.inspectId && !next.blueprintId) return { ...live[0], complete: false };
        }
        if (next.id === 'arrival' && !colony.data.arrival) {
          const services = rows.find((row) => row.id === 'services');
          if (services?.progress?.[0] === 0) return { ...services, complete: false };
        }
        return next;
      }
      return (
        rows.find((row) => row.id.startsWith('replace:') && !row.complete) ??
        rows.find(
          (row) =>
            (row.id.startsWith('exchange-') ||
              row.id.startsWith('oxygen-') ||
              row.id.startsWith('planet-')) &&
            !row.complete
        )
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
      for (const { source } of useSupplyStore().replacements) {
        const activeOrder = orderFor(production.data, source.id);
        if (activeOrder) {
          if (activeOrder.hold) warnings.push(source.kind + ' · ' + activeOrder.hold);
          else if (!activeOrder.budget && activeOrder.candidate && !source.left)
            warnings.push(source.kind + ' · Review the replacement site in the Terr-C console.');
          continue;
        }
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
      const air = c.data.atmosphere;
      if (air.awards >= OPEN_SKY_AWARD && !airAt(air).breathable)
        warnings.push(
          'Outdoor suits resealed. Check pressure, CO₂ and heating at an Atmospheric Exchange.'
        );
      for (const station of PLANET_INDUSTRY) {
        const sites = useBuildingStore().placedBuildings.filter(
          (s) => s.blueprintId === station.id
        );
        if ((!sites.length && air.awards < OPEN_SKY_AWARD) || atClimateTarget(air, station.id))
          continue;
        if (
          !sites.some(
            (s) =>
              machines.isMachineEnabled(s.id) &&
              production.data.units[s.id]?.status === station.activity
          )
        )
          warnings.push(
            `${station.name} offline. Check power and deliveries. ${station.pipeline}.`
          );
      }
      if (!production.ready && production.message) warnings.push(production.message);
      return warnings;
    },
  },
  actions: {
    async remember() {
      const ordered = activeOrder(this.objectives, this.next, this.activated);
      if (ordered.join() !== this.activated.join()) {
        try {
          await saveRecord(KEY + '-active', ordered);
          this.activated = ordered;
        } catch {
          return false;
        }
      }
      const completed = [
        ...new Set([
          ...this.completed,
          ...this.objectives.filter((row) => row.complete).map((row) => row.id),
        ]),
      ];
      if (completed.length === this.completed.length) return;
      try {
        this.completed = (await updateRecord<string[]>(KEY, (saved = []) => [
          ...new Set([...saved, ...completed]),
        ]))!;
        return true;
      } catch {
        return false;
      }
    },
    openTarget(objective: Pick<QuestObjective, 'inspectId' | 'blueprintId'> | QuestObjective) {
      const buildings = useBuildingStore();
      if (buildings.isPlacementPending) return;
      if (buildings.worldBuild) buildings.exitWorldBuild();
      const sections: Record<string, string> = {
        storage: 'inventory',
        processing: 'production-panel',
        logistics: 'production-panel',
        excavation: 'excavator-work-panel',
        biology: 'irrigation',
        food: 'irrigation',
      };
      const full = objective as Partial<QuestObjective>;
      const section = full.section ?? (full.id ? sections[full.id] : undefined);
      if (section && objective.inspectId) {
        const recipe =
          section === 'factory-bays' && full.recipeId
            ? { id: full.recipeId, batches: full.recipeBatches ?? 1 }
            : undefined;
        requestMachineSection(objective.inspectId, section, recipe ?? full.orderRecipe);
      }
      if (objective.inspectId === 'terr_a') {
        buildings.exitBuildMode();
        useMachineStore().openMachine('terr_a', 'terr_a');
        if (section === 'colony-ops') useTerraUiStore().openColony();
        else if (section === 'ore-survey-panel') useTerraUiStore().openDiscoveries();
      } else if (objective.inspectId) {
        const site = buildings.placedBuildings.find((site) => site.id === objective.inspectId);
        if (!site) return;
        buildings.exitBuildMode();
        useMachineStore().openMachine(site.id, site.blueprintId);
      } else if (objective.blueprintId) {
        useMachineStore().closeMachine();
        buildings.cancelPlacement();
        buildings.openConstruction(objective.blueprintId);
      }
      document.exitPointerLock?.();
    },
  },
});
