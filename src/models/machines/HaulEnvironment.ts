import { BuildRegistry } from '@/models/building/BuildRegistry';
import type { ProductionNavigation, ProductionSite, ProductionState } from './Production';
import { ROVER_DRIVE, type DockEnvelope } from './GroundNavigation';
import { worldPosition, type Point2 } from './Spatial';

// Surveys and live driving must use the same pad, vehicle and obstacle geometry.
export function haulDock(
  endpoint: ProductionSite,
  live: ReadonlyMap<string, ProductionSite>,
  origin: Point2
): DockEnvelope {
  const foundation = live.get(endpoint.foundationId ?? '');
  const dockSite = foundation?.blueprintId === 'terrain_pad_01' ? foundation : endpoint;
  const dockPosition = worldPosition(dockSite, origin);
  return {
    x: dockPosition.x,
    z: dockPosition.z,
    radius: BuildRegistry.getById(dockSite.blueprintId)?.footprintRadius ?? 2,
  };
}

export function haulDrive(
  state: ProductionState,
  sites: readonly ProductionSite[],
  site: ProductionSite,
  navigation: ProductionNavigation
) {
  const home = worldPosition(site, navigation.engineOrigin);
  const obstacles = sites
    .filter((other) => other.id !== site.id)
    .map((other) => {
      const driving = other.blueprintId === 'hauler_01' ? state.units[other.id]?.motion : undefined;
      const point = driving?.position ?? worldPosition(other, navigation.engineOrigin);
      return {
        id: other.id,
        mobile: other.blueprintId === 'hauler_01',
        onLane: driving?.path[driving.waypoint]?.lane,
        y: point.y,
        x: point.x,
        z: point.z,
        radius:
          other.blueprintId === 'hauler_01'
            ? ROVER_DRIVE.radius
            : (BuildRegistry.getById(other.blueprintId)?.footprintRadius ?? 2),
      };
    });
  return {
    home,
    heading: site.rotation
      ? Math.atan2(
          2 * (site.rotation.w * site.rotation.y + site.rotation.x * site.rotation.z),
          1 - 2 * (site.rotation.x ** 2 + site.rotation.y ** 2)
        )
      : 0,
    environment: {
      ...navigation.ground,
      roads: state.roads ?? navigation.ground.roads,
      vehicleId: site.id,
      obstacles: [...obstacles, ...navigation.ground.obstacles],
      bounds: { center: home, radius: ROVER_DRIVE.range },
    },
  };
}
