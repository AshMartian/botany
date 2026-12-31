import { getActivePinia } from 'pinia';
import { useMachineStore } from './machineStore';

/** Scene previews outside a colony use the fixture's display brightness. */
export function growLightLevel(id: string) {
  if (!getActivePinia()) return 1;
  return useMachineStore().powerDispatch.growLights.get(id)?.level ?? 0;
}

// Keep control panels and the drone inspector on the same delivered vs
// requested numbers, including an isolated circuit or a switched-off host.
export function lightingReading(id: string) {
  const grid = useMachineStore().powerDispatch;
  const light = grid.growLights.get(id);
  if (!light) return { label: 'Lights off', power: '0 kW', limited: false };
  const supply = grid.siteEfficiency?.get(id) ?? grid.gridEfficiency;
  const limited = supply < 1 - 1e-8;
  const demand = +light.demandKw.toFixed(2);
  const label = !supply
    ? 'No power'
    : !light.level
      ? 'Daylight'
      : 'Grow lights ' + Math.max(1, Math.round(light.level * 100)) + '%';
  const power = limited
    ? `${+(light.demandKw * supply).toFixed(2)} / ${demand} kW`
    : demand + ' kW';
  return { label, power, limited };
}
