import type { SiteLine } from '@/models/building/SitePlan';
import { PIPE, TANK, type Circuit } from './Irrigation';

/** Tanks and junctions do not draw grid power. Show their water state instead. */
export function waterHubStatus(
  id: string,
  blueprintId: string,
  circuit?: Circuit,
  lines: readonly SiteLine[] = []
) {
  if (blueprintId !== TANK && blueprintId !== PIPE) return circuit?.status;
  if (
    lines.some(
      (l) =>
        l.kind === 'pipe' &&
        !l.paused &&
        (l.from === id || l.to === id) &&
        (l.status === 'Fed 1 L' || l.status === 'Fed 1 L reverse')
    )
  )
    return 'Supplying refinery';
  if ((circuit?.storedDelta ?? 0) > 1e-9) return 'Filling';
  if ((circuit?.storedDelta ?? 0) < -1e-9) return 'Discharging';
  return !circuit?.status || circuit.status === 'No power' || circuit.status === 'Idle'
    ? blueprintId === TANK
      ? 'Passive storage'
      : 'Passive junction'
    : circuit.status;
}
