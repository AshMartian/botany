import { Vector3, type PickingInfo } from '@babylonjs/core';
import { clearance } from '@/models/building/SitePlan';
import { beltPath } from '@/models/building/FactoryLayout';
import { beltKey } from '@/models/machines/FactoryEnergy';
import { useProductionStore } from '@/stores/productionStore';

// The factory renderer merges its rollers. Resolve a hit in local floor
// coordinates, retaining the single collision mesh and the normal depth test.
export function connectionTarget(hit: PickingInfo) {
  const mesh = hit.pickedMesh,
    m = mesh?.metadata;
  if (!mesh || !m) return;
  const line = m.siteLineId || m.routeSignal;
  if (line) return { id: String(line), run: '' };
  if (!m.buildingId) return;
  if (m.internalLoad || m.inlet)
    return { id: m.buildingId as string, run: String(m.internalLoad || m.inlet) };
  if (!m.internalConveyor || !hit.pickedPoint || !mesh.parent) return;
  const unit = useProductionStore().data.units[m.buildingId];
  if (!unit?.belts?.length) return;
  const local = Vector3.TransformCoordinates(
    hit.pickedPoint,
    mesh.parent.getWorldMatrix().clone().invert()
  );
  let best = 0.42,
    run = '';
  for (const belt of unit.belts) {
    const path = beltPath(belt.from, belt.to, unit.bays ?? []);
    let d = Infinity;
    for (let i = 1; i < path.length; i++) d = Math.min(d, clearance(path[i - 1], path[i], local));
    if (d < best - 0.01) {
      run = beltKey(belt);
      best = d;
    } else if (run && Math.abs(best - d) < 0.01) run = 'junction';
  }
  if (run) return { id: m.buildingId as string, run };
}
