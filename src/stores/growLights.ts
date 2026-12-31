import { FLOODLIGHT } from '@/models/building/FloodlightSpec';
import { getActivePinia } from 'pinia';
import { useMachineStore } from './machineStore';

/** Scene previews outside a colony use the fixture's display brightness. */
export function growLightLevel(id: string) {
  if (!getActivePinia()) return 1;
  return useMachineStore().powerDispatch.growLights.get(id)?.level ?? 0;
}

// Keep control panels and the drone inspector on the same delivered vs
// requested numbers, including an isolated circuit or a switched-off host.
export function lightingReading(id: string, blueprintId?: string) {
  const machines = useMachineStore();
  if (machines.scheduledOff.has(id) && !machines.manuallyDisabled[id])
    return { label: 'Outside active hours', power: '0 kW', limited: false };
  const grid = machines.powerDispatch;
  const light = grid.growLights.get(id);
  if (!light || light.idle) return { label: light?.idle ?? 'Lights off', power: '0 kW', limited: false };
  const supply = grid.siteEfficiency?.get(id) ?? grid.gridEfficiency;
  const limited = light.demandKw > 0 && supply < 1 - 1e-8;
  const demand = +light.demandKw.toFixed(2);
  const label =
    !supply && limited
      ? 'No power'
      : !light.level
        ? 'Daylight'
        : (blueprintId === FLOODLIGHT.id ? 'Floodlight ' : 'Grow lights ') +
          Math.max(1, Math.round(light.level * 100)) +
          '%';
  const power = limited
    ? `${+(light.demandKw * supply).toFixed(2)} / ${demand} kW`
    : demand + ' kW';
  return { label, power, limited };
}
