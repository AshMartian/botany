import { climateAt } from '@/models/MarsClimate';
import { GRID_BATTERY } from '@/models/machines/FactoryEnergy';
import { getMachineDemandKw, MachineRegistry } from '@/models/machines/MachineSDK';
import { POWERPACK } from '@/models/machines/Powerpack';
import { assay, soilCharge } from '@/models/machines/RegolithRecovery';
import { useBuildingStore } from './buildingStore';
import { useMachineStore } from './machineStore';
import { useMaterialStore } from './materialStore';
import { useProductionStore } from './productionStore';
import type { QuestObjective } from './questStore';

export function nightPower(done: boolean): QuestObjective {
  const machines = useMachineStore();
  const sites = useBuildingStore().placedBuildings;
  const { units } = useProductionStore().data;
  const finished = {
    id: 'night-power',
    complete: true,
    title: 'Store power for wind lulls',
    detail:
      'Night reserve established. Check a pylon for live backup time before adding more loads.',
  };
  if (done) return finished;
  const sky = climateAt();
  const seconds = sky.daylight ? sky.secondsToSunset : sky.secondsToSunrise;
  const timing = Number.isFinite(seconds)
    ? Math.ceil(seconds / 60) + ' min to ' + (sky.daylight ? 'sunset' : 'sunrise')
    : sky.daylight
      ? 'Polar day'
      : 'Polar night';
  const row: QuestObjective = {
    id: 'night-power',
    complete: false,
    title: 'Build a Power Pylon',
    detail: timing + '. No cable needed. Keep refining Aluminium for turbine parts and Lithium.',
  };
  const banks = sites.filter(
    (s) => s.blueprintId === GRID_BATTERY.host || s.blueprintId === POWERPACK.host
  );
  const online = banks.find((s) => machines.powerDispatch.batteryKw?.has(s.id));
  const bank = online ?? banks.find((s) => machines.isMachineEnabled(s.id)) ?? banks[0];
  if (!bank) return { ...row, blueprintId: GRID_BATTERY.host, fundingMode: 'field-bootstrap' };
  const panel = { ...row, inspectId: bank.id, section: 'grid-battery' };
  if (!machines.isMachineEnabled(bank.id))
    return {
      ...panel,
      title: 'Resume the battery station',
      detail: timing + '. Turn this station on to store power.',
    };
  if (!online) {
    const sources = sites.filter((s) => s.blueprintId === 'refinery_01');
    const saved = (id: string) => units[id]?.residue?.lithium ?? 0;
    const ready = sources.find((s) => units[s.id]?.stock.lithium > 0);
    const source =
      ready ??
      sources
        .filter((s) => machines.isMachineEnabled(s.id))
        .sort((a, b) => saved(b.id) - saved(a.id))[0];
    if (!useMaterialStore().count('Lithium')) {
      if (!source)
        return sources.length
          ? {
              ...row,
              title: 'Resume the Refinery',
              inspectId: sources[0].id,
              detail: timing + '. Turn the Refinery on to recover Lithium.',
            }
          : {
              ...row,
              title: 'Build a Refinery for Lithium',
              blueprintId: 'refinery_01',
              detail: timing + '. Recover Lithium alongside Aluminium without water.',
            };
      const amount = soilCharge('recover_aluminium')!.regolith;
      const li = assay.lithium;
      const batches = Math.ceil((li.item - saved(source.id)) / ((amount * li.ppm * li.dry) / 100));
      const needed = Math.max(0, batches * amount - (units[source.id]?.stock.regolith ?? 0));
      const feed = needed
        ? ` Load ${needed} Regolith as space opens.`
        : ' Enough Regolith buffered.';
      return {
        ...row,
        title: ready ? 'Collect Lithium for the battery' : 'Recover Lithium without water',
        inspectId: source.id,
        section: ready ? 'inventory' : 'production-panel',
        detail: ready
          ? `${timing}. In Inventory, take 1 Lithium from the Refinery buffer.`
          : `${timing}. Run Auto → Aluminium for ${batches} more ${batches === 1 ? 'batch' : 'batches'}.${feed}`,
      };
    }
    const { wire, iron, lithium } = GRID_BATTERY.cost;
    return {
      ...panel,
      title: 'Install a grid battery',
      detail: `${timing}. In Operate, install with ${lithium} Lithium, ${iron} Iron and ${wire} Wire.`,
    };
  }
  const wind = sites.filter(
    (s) => s.blueprintId === 'wind_turbine_01' && machines.isMachineEnabled(s.id)
  ).length;
  const wh = Math.floor(machines.gridReserve.stored * 1000 + 1e-6);
  // One full pylon lasts 7½ minutes at pump load. With no second
  // turbine, size the alternative for a whole local night, rounded up
  // to the same tenth of a kWh shown in the journal.
  const pumpKw = getMachineDemandKw(MachineRegistry.get('water_extractor_01')!);
  const nightWh = Math.max(500, Math.ceil((sky.nightSeconds * pumpKw) / 360) * 100);
  if (wh >= nightWh || (wind >= 2 && wh >= 500)) return finished;
  const paused = sites.find(
    (s) => s.blueprintId === 'wind_turbine_01' && !machines.isMachineEnabled(s.id)
  );
  if (wind < 2 && paused)
    return {
      ...row,
      title: 'Resume the Wind Turbine',
      inspectId: paused.id,
      detail: timing + '. Turn this turbine on to charge the battery before adding more loads.',
    };
  if (wind < 2)
    return {
      ...row,
      title: wind ? 'Add a second Wind Turbine' : 'Build two Wind Turbines',
      blueprintId: 'wind_turbine_01',
      fundingMode: 'field-bootstrap',
      detail:
        timing +
        '. Aim for two turbines and 500 Wh.' +
        (Number.isFinite(nightWh)
          ? ` Without wind, store ${nightWh / 1000} kWh for one pump overnight.`
          : ' Solar is offline through polar night.'),
      progress: [wind, 2, 'wind turbines'],
    };
  return {
    ...panel,
    title: 'Store power for wind lulls',
    detail:
      timing +
      `. Pause extra loads to charge. 500 Wh runs one ${pumpKw} kW pump for 3m 45s without wind.`,
    progress: [Math.min(500, wh), 500, 'Wh'],
  };
}
