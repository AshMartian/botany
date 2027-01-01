import { Matrix, Quaternion, TransformNode, Vector3 } from '@babylonjs/core';
import { localSun } from '@/models/scene/SunShadows';
import { SOLAR_TILT } from '@/models/building/SolarModel';
import { solarOperation, type SolarWeather } from '@/models/machines/SolarArray';
import type { PlanetPoint, TerrainChart } from '@/models/terrain/PlanetTopology';
import { shallowReactive } from 'vue';

// Ephemeral presentation feedback; never saved or used by the power dispatch.
const visibleStates = shallowReactive(new Map<string, { root: TransformNode; label: string }>());
export function solarVisualStatus(id: string) {
  return visibleStates.get(id)?.label;
}

type Weather = SolarWeather & { east: number; north: number };
type Rig = {
  head: TransformNode;
  inner: TransformNode[];
  outer: TransformNode[];
  cap: TransformNode;
  cleaner: TransformNode;
  opening: number;
  time: number;
  wipers: TransformNode[];
  outerWipers: TransformNode[];
  spindle: TransformNode;
};
const approach = (from: number, to: number, max: number) =>
  from + Math.max(-max, Math.min(max, to - from));

/** Shared by instanced structures and standalone validation. Never mutates a save. */
export function solarAnimator() {
  const rigs = new Map<TransformNode, Rig>();
  const sun = Vector3.Zero(),
    axis = Vector3.Zero(),
    inverse = Matrix.Identity();
  function update(
    root: TransformNode,
    point: PlanetPoint,
    chart: TerrainChart,
    weather: Weather,
    enabled: boolean,
    clock: number,
    seconds: number
  ) {
    let rig = rigs.get(root);
    const first = !rig;
    if (!rig) {
      const children = root
        .getDescendants(false)
        .filter((n): n is TransformNode => n instanceof TransformNode);
      const named = (suffix: string) => children.find((n) => n.name.endsWith(suffix))!;
      const head = named('_solar_head');
      if (!head) return;
      rig = {
        head,
        inner: [],
        outer: [],
        cap: named('_solar_cap'),
        cleaner: named('_solar_cleaner'),
        opening: solarOperation(weather, enabled).opening,
        time: clock,
        wipers: [],
        outerWipers: [],
        spindle: named('_solar_spindle'),
      };
      for (let i = 0; i < 8; i++) {
        rig.inner.push(named('_solar_inner_' + i));
        rig.outer.push(named('_solar_outer_' + i));
        rig.wipers.push(named('_solar_inner_wiper_' + i));
        rig.outerWipers.push(named('_solar_outer_wiper_' + i));
      }
      rigs.set(root, rig);
      root.onDisposeObservable.addOnce(() => rigs.delete(root));
    }
    const operation = solarOperation(weather, enabled);
    // Consume only elapsed simulation time, spreading each second over frames.
    // A stopped clock cannot run an endless animation or clean repeatedly.
    const dt = Math.min(Math.max(0, seconds), 0.1, Math.max(0, clock - rig.time));
    rig.time += dt;
    if (clock < rig.time) {
      rig.time = clock;
      rig.opening = operation.opening;
    }
    rig.opening = first ? operation.opening : approach(rig.opening, operation.opening, dt * 0.2);
    const opening = rig.opening,
      closed = 1 - opening;
    const maintenance = solarOperation(
      {
        ...weather,
        secondsToSunset: weather.secondsToSunset + clock - rig.time,
        localHour: weather.localHour - (clock - rig.time) / 60,
      },
      enabled
    );
    localSun(weather, point, chart, sun);
    root.computeWorldMatrix(true).invertToRef(inverse);
    Vector3.TransformNormalToRef(sun, inverse, sun);
    sun.normalize();
    Vector3.CrossToRef(Vector3.UpReadOnly, sun, axis);
    const angle =
      Math.min(SOLAR_TILT, Math.acos(Math.max(-1, Math.min(1, sun.y)))) *
      Math.max(0, (opening - 0.72) / 0.28);
    const target =
      axis.lengthSquared() < 1e-10
        ? Quaternion.Identity()
        : Quaternion.RotationAxis(axis.normalize(), angle);
    const current = (rig.head.rotationQuaternion ??= target.clone());
    const distance = 2 * Math.acos(Math.min(1, Math.abs(Quaternion.Dot(current, target))));
    if (first) current.copyFrom(target);
    else
      Quaternion.SlerpToRef(
        current,
        target,
        distance < 1e-8 ? 1 : Math.min(1, (dt * 0.45) / distance),
        current
      );
    for (let i = 0; i < 8; i++) {
      rig.inner[i].rotation.x = -0.03 - 0.97 * closed;
      rig.outer[i].rotation.x = -0.1 - 1.25 * closed;
    }
    rig.cap.position.y = 1.01 * closed;
    rig.spindle.scaling.y = 0.15 + rig.cap.position.y;
    const sweep =
      maintenance.cleaning && opening < 0.03
        ? Math.sin(maintenance.cleanPhase * Math.PI * 2) ** 2
        : 0;
    for (const wiper of rig.wipers) {
      wiper.position.z = 0.12 + 0.62 * sweep;
      wiper.scaling.x =
        ((0.036 + 0.516 * Math.sin((Math.PI * wiper.position.z) / 1.45) ** 0.72) * 0.92) / 0.3;
    }
    for (const wiper of rig.outerWipers) {
      wiper.position.z = 0.05 + 0.54 * sweep;
      wiper.scaling.x =
        ((0.036 + 0.516 * Math.sin((Math.PI * (0.8 + wiper.position.z)) / 1.45) ** 0.72) * 0.92) /
        0.3;
    }
    // Internal brushes run two out-and-back cycles after the shell closes.
    rig.cleaner.rotation.y =
      maintenance.cleaning && opening < 0.03
        ? Math.sin(maintenance.cleanPhase * Math.PI * 4) * Math.PI
        : 0;
    rig.head.metadata = {
      ...rig.head.metadata,
      solarOpening: opening,
      solarTarget: operation.opening,
      solarStatus: operation.label,
      solarCleaning: operation.cleaning,
      solarClock: clock,
    };
    if (root.name.startsWith('placed_') && root.name.endsWith('_root')) {
      const id = root.name.slice(7, -5);
      const label =
        Math.abs(opening - operation.opening) > 0.02
          ? opening > operation.opening
            ? 'Closing · ' + operation.label.toLowerCase()
            : 'Opening to sunlight'
          : operation.label;
      if (visibleStates.get(id)?.root !== root)
        root.onDisposeObservable.addOnce(() => {
          if (visibleStates.get(id)?.root === root) visibleStates.delete(id);
        });
      if (visibleStates.get(id)?.label !== label || visibleStates.get(id)?.root !== root)
        visibleStates.set(id, { root, label });
    }
  }
  return {
    update,
    dispose() {
      for (const [id, value] of visibleStates) if (rigs.has(value.root)) visibleStates.delete(id);
      rigs.clear();
    },
  };
}
