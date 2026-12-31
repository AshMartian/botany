import type { MachineWidgetSpec } from '@/models/machines/MachineSDK';

export type ConsoleMode = 'automation' | 'manage' | 'craft' | 'bulk' | 'queue';

// The machine definition owns its capabilities. These labels only describe the
// first tab. Unknown assets still get their SDK overview and shared management.
export function operationLabel(blueprint: string) {
  switch (blueprint) {
    case 'replicator_01':
      return 'Automation';
    case 'moxie_01':
    case 'sabatier_01':
      return 'Atmospheric process';
    case 'storage_depot_01':
      return 'Storage';
    case 'industrial_factory_01':
      return 'Production';
    case 'excavator_01':
    case 'polar_harvester_01':
      return 'Extraction';
    case 'hauler_01':
      return 'Dispatch';
    case 'rover_pad_01':
      return 'Service';
    case 'water_tank_01':
    case 'water_extractor_01':
      return 'Water';
    case 'landing_pad_01':
      return 'Flights';
    case 'terrain_pad_01':
      return 'Foundation';
    case 'solar_array_01':
    case 'wind_turbine_01':
    case 'methane_generator_01':
    case 'powerpack_01':
    case 'street_light_01':
    case 'power_pylon_01':
      return 'Power grid';
    default:
      return 'Overview';
  }
}

export function consoleWidgets(widgets: MachineWidgetSpec[], mode: ConsoleMode, blueprint: string) {
  if (blueprint === 'terr_a') return widgets;
  const result: MachineWidgetSpec[] = [];
  const manage = mode === 'manage';
  const primary = mode === 'automation';
  const overview = ['Overview', 'Power grid'].includes(operationLabel(blueprint));
  const hasStatus = widgets.some((w) => w.type === 'status-banner');
  for (const widget of widgets) {
    switch (widget.type) {
      case 'action-buttons': {
        const actions = widget.actions.filter(({ id }) => {
          if (id === 'toggle-power') return manage && !hasStatus;
          return id === 'dismantle' ? manage : primary;
        });
        if (actions.length) result.push({ ...widget, actions });
        break;
      }
      case 'status-banner':
        if (manage) result.unshift(widget);
        break;
      case 'power-grid-panel':
      case 'automation-ports':
        if (overview ? primary : manage) result.push(widget);
        break;
      case 'crafting-station':
        if (blueprint === 'replicator_01' ? mode === 'craft' || mode === 'bulk' : primary)
          result.push(widget);
        break;
    }
  }
  // Put recovery after diagnostics on each console, regardless of SDK widget order.
  return result.sort(
    (a, b) => Number(a.type === 'action-buttons') - Number(b.type === 'action-buttons')
  );
}
