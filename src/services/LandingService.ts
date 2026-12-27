import { coatedMetal } from '@/models/scene/SurfaceMaterials';
import { TRADE_SECONDS } from '@/models/machines/Trade';
import { useProductionStore } from '@/stores/productionStore';
import { MeshBuilder, Scene, PBRMaterial, TransformNode } from '@babylonjs/core';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { LANDER } from '@/models/machines/Irrigation';

function rocket(scene: Scene) {
  const root = new TransformNode('Earth freighter', scene);
  function coat(hex: string) {
    return coatedMetal(scene, 'freighter', hex);
  }
  const shell = coat('#dfdfd2'),
    engine = coat('#263440'),
    stripe = coat('#ef9139');
  function drum(y: number, h: number, base: number, top: number, mat: PBRMaterial) {
    const mesh = MeshBuilder.CreateCylinder(
      'cargo module',
      { diameterBottom: base, diameterTop: top, height: h, tessellation: 16 },
      scene
    );
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.parent = root;
    mesh.position.y = y;
    return mesh;
  }
  drum(2.65, 3.6, 1.75, 1.75, shell);
  drum(4.98, 1.1, 1.75, 0.34, shell);
  drum(4, 0.32, 1.8, 1.8, stripe);
  drum(0.55, 0.65, 1.1, 0.66, engine);
  for (let i = 0; i < 4; i++) {
    const a = (Math.PI * i) / 2;
    const leg = drum(0.82, 1.86, 0.21, 0.13, engine);
    leg.position.set(Math.cos(a) * 1.04, 0.85, Math.sin(a) * 1.04);
    leg.rotation.z = 0.44;
    leg.rotation.y = -a;
  }
  return root;
}
export function startLandings(scene: Scene) {
  const colony = useColonyStore(),
    buildings = useBuildingStore();
  const tradeStore = useProductionStore();
  const ships = new Map<string, TransformNode>();
  let last = performance.now();
  scene.onBeforeRenderObservable.add(() => {
    const now = performance.now(),
      dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const flights = new Map<string, NonNullable<typeof tradeStore.data.trades>[string]>();
    for (const [id, order] of Object.entries(tradeStore.data.trades ?? {})) {
      if (!order.escrow) continue;
      const arrival = order.shipment?.padId ?? id;
      if ((flights.get(arrival)?.elapsed ?? -1) < order.elapsed) flights.set(arrival, order);
    }
    for (const b of buildings.placedBuildings) {
      if (b.blueprintId !== LANDER) continue;
      const trade = flights.get(b.id);
      const paid = trade?.escrow;
      const f = paid
        ? { elapsed: trade.elapsed, waiting: trade.phase === 'landed' ? 1 : 0 }
        : colony.data.flights[b.id];
      if (!f) continue;
      const remaining = paid
        ? ((TRADE_SECONDS - f.elapsed) * colony.flightTime) / TRADE_SECONDS
        : Math.max(0, (colony.baseFlightTime - f.elapsed) / colony.flightRate);
      if (!ships.has(b.id) && (f.waiting || remaining <= 8)) {
        const ship = rocket(scene);
        ship.position.copyFromFloats(
          b.position.x,
          b.position.y + (f.waiting ? 0.4 : 45),
          b.position.z
        );
        ships.set(b.id, ship);
      }
      const ship = ships.get(b.id);
      if (!ship) continue;
      const altitude = f.waiting ? 0 : remaining <= 8 ? remaining * remaining * 0.64 : 65;
      ship.position.y +=
        (b.position.y + 0.4 + altitude - ship.position.y) * (1 - Math.exp(-dt * 3));
      if (altitude === 65 && ship.position.y > b.position.y + 60) {
        ship.dispose(false, true);
        ships.delete(b.id);
      }
    }
    for (const [id, ship] of ships)
      if (!colony.data.flights[id] && !flights.has(id)) {
        ship.dispose(false, true);
        ships.delete(id);
      }
  });
}
