import { Color3, Mesh, MeshBuilder, StandardMaterial, Vector3, type Scene } from '@babylonjs/core';
import { BELT_TRAVEL, lineTools, type SiteLine } from '@/models/building/SitePlan';

// A travelling indicator per active span. It cannot transfer an item or advance simulation time.
interface Marker {
  mesh: Mesh;
  path: Vector3[];
  cumulative: number[];
  segment: number;
  headings: number[];
  phase: number;
  speed: number;
  parcel?: number;
}
function geometry(scene: Scene, line: SiteLine) {
  const belt = line.kind === 'belt';
  const parts: Mesh[] = [];
  if (belt) {
    // One compact load with twin retaining straps, inset between the rails.
    const box = MeshBuilder.CreateBox(
      'belt-load',
      { width: 0.5, height: 0.34, depth: 0.56 },
      scene
    );
    parts.push(box);
    for (const z of [-0.16, 0.16]) {
      const rim = MeshBuilder.CreateBox(
        'belt-rim',
        { width: 0.54, height: 0.39, depth: 0.05 },
        scene
      );
      rim.position.z = z;
      parts.push(rim);
    }
  } else {
    for (const side of [-1, 1]) {
      const wing = MeshBuilder.CreateBox(
        'flow-wing',
        { width: 0.11, height: 0.105, depth: 0.41 },
        scene
      );
      wing.rotation.y = -side * 0.65;
      wing.position.x = side * 0.115;
      parts.push(wing);
    }
  }
  const mesh = Mesh.MergeMeshes(parts, true);
  if (!mesh) throw Error('Cannot create route signal');
  mesh.name = 'route-signal-' + line.id;
  if (!belt) mesh.scaling.setAll(line.kind === 'wire' ? 0.69 : 0.8);
  mesh.isPickable = false;
  mesh.receiveShadows = false;
  mesh.metadata = { routeSignal: line.id, kind: line.kind };
  return mesh;
}
function locate(m: Marker) {
  const { mesh, cumulative, path } = m;
  const t = m.phase * cumulative[cumulative.length - 1];
  let i = m.segment;
  while (i > 1 && cumulative[i - 1] > t) i--;
  while (i < path.length - 1 && cumulative[i] < t) i++;
  m.segment = i;
  const a = path[i - 1],
    b = path[i];
  const fraction = (t - cumulative[i - 1]) / Math.max(0.0001, cumulative[i] - cumulative[i - 1]);
  Vector3.LerpToRef(a, b, fraction, mesh.position);
  mesh.position.y +=
    mesh.metadata.kind === 'belt' ? 0.33 : mesh.metadata.kind === 'wire' ? 0.175 : 0.215;
  const direction = Math.sign(m.speed);
  const heading =
    mesh.metadata.kind === 'belt'
      ? m.headings[i - 1] + (m.headings[i] - m.headings[i - 1]) * fraction
      : Math.atan2((b.x - a.x) * direction, (b.z - a.z) * direction);
  mesh.rotation.set(
    -Math.atan2((b.y - a.y) * direction, Math.hypot(b.x - a.x, b.z - a.z)),
    heading,
    0
  );
}
export function routeSignals(scene: Scene) {
  const markers = new Map<string, Marker>(),
    materials = new Map<string, StandardMaterial>();
  const reduced =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (!markers.size || (reduced && reduced.matches)) return;
    const dt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    for (const m of markers.values()) {
      m.phase =
        m.parcel === undefined
          ? (m.phase + dt * m.speed + 1) % 1
          : Math.min(1, m.phase + dt * m.speed);
      locate(m);
    }
  });
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(observer);
    markers.clear();
    materials.clear();
  });
  return {
    show(line: SiteLine, path: Vector3[], speed: number, parcel?: number) {
      if (path.length < 2 || (!speed && parcel === undefined)) return;
      let marker = markers.get(line.id);
      if (!marker) {
        const mesh = geometry(scene, line);
        marker = {
          mesh,
          path,
          cumulative: [],
          segment: 1,
          headings: [],
          phase: line.kind === 'belt' ? line.progress / BELT_TRAVEL : 0.5,
          speed,
        };
        markers.set(line.id, marker);
      }
      const { mesh } = marker;
      const tint =
        line.kind !== 'belt'
          ? lineTools[line.kind].color
          : /iron|regolith|rotor/.test(line.item)
            ? '#ff9551'
            : /water|silica|silicon/.test(line.item)
              ? '#7edfff'
              : '#b5ed8d';
      let mat = materials.get(tint);
      if (!mat) {
        mat = new StandardMaterial('route-signal-' + tint, scene);
        mat.diffuseColor = Color3.FromHexString(tint);
        mat.emissiveColor = mat.diffuseColor.scale(line.kind === 'belt' ? 0.38 : 0.94);
        materials.set(tint, mat);
      }
      mesh.material = mat;
      mesh.metadata.item = line.kind === 'belt' ? line.item : undefined;
      mesh.metadata.direction = Math.sign(speed);
      marker.speed = speed;
      marker.path = path;
      if (line.kind === 'belt') {
        let last = 0;
        const yaw = path.slice(1).map((p, i) => {
          let angle = Math.atan2(p.x - path[i].x, p.z - path[i].z);
          while (angle - last > Math.PI) angle -= 2 * Math.PI;
          while (angle - last < -Math.PI) angle += 2 * Math.PI;
          return (last = angle);
        });
        marker.headings = path.map((_, i) => ((yaw[i - 1] ?? yaw[0]) + (yaw[i] ?? last)) / 2);
      }
      marker.cumulative = [0];
      marker.segment = 1;
      for (let i = 1; i < path.length; i++)
        marker.cumulative.push(marker.cumulative[i - 1] + Vector3.Distance(path[i - 1], path[i]));
      if (parcel !== undefined) {
        if (marker.parcel !== parcel || !speed) marker.phase = parcel;
      } else if (reduced && reduced.matches) marker.phase = 0.5;
      marker.parcel = parcel;
      locate(marker);
    },
    finish(active: Set<string>) {
      for (const [id, m] of markers)
        if (!active.has(id)) {
          m.mesh.dispose();
          markers.delete(id);
        }
    },
  };
}
