import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Vector3,
  type Scene,
} from '@babylonjs/core';

export interface FlightMapVector {
  x: number;
  y: number;
  z: number;
}
/** Coordinates are already in the atlas globe frame and display radius. */
export interface FlightMapTrajectory {
  points: FlightMapVector[];
  planned?: FlightMapVector[];
  ship: FlightMapVector;
  apoapsis?: FlightMapVector | null;
  periapsis?: FlightMapVector | null;
  impact?: FlightMapVector | null;
}

/** One bounded overlay in the existing atlas scene; never creates another engine. */
export function createFlightTrajectoryLayer(
  scene: Scene,
  registerMarker?: (mesh: Mesh, diameter: number) => void
) {
  const markers = new Map<string, Mesh>();
  let coast: Mesh | undefined, planned: Mesh | undefined;
  const vector = (p: FlightMapVector) => new Vector3(p.x, p.y, p.z);
  function marker(name: string, text: string, color: string) {
    let mesh = markers.get(name);
    if (mesh) return mesh;
    mesh = MeshBuilder.CreateSphere(name, { diameter: 0.045, segments: 8 }, scene);
    const material = new StandardMaterial(name + '-material', scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.FromHexString(color);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.metadata = { flightTrajectoryMarker: text };
    registerMarker?.(mesh, 0.045);
    // Textures need a canvas in the browser. NullEngine tests still exercise the markers.
    if (typeof document !== 'undefined' && scene.getEngine().getRenderingCanvas()) {
      const label = MeshBuilder.CreatePlane(name + '-label', { width: 0.16, height: 0.08 }, scene);
      label.parent = mesh;
      label.position.y = 0.08;
      label.billboardMode = Mesh.BILLBOARDMODE_ALL;
      label.isPickable = false;
      const texture = new DynamicTexture(name + '-text', { width: 128, height: 64 }, scene, false);
      texture.hasAlpha = true;
      texture.drawText(text, null, 45, 'bold 38px system-ui', color, 'transparent', true);
      const face = new StandardMaterial(name + '-label-material', scene);
      face.diffuseTexture = texture;
      face.opacityTexture = texture;
      face.emissiveColor = Color3.White();
      face.disableLighting = true;
      face.backFaceCulling = false;
      label.material = face;
    }
    markers.set(name, mesh);
    return mesh;
  }
  function line(name: string, points: FlightMapVector[] | undefined, color: string) {
    if (!points || points.length < 2) return undefined;
    const bounded = points.slice(0, 513).map(vector);
    const segments = [];
    for (let i = 0; i + 1 < bounded.length; i += 2) segments.push([bounded[i], bounded[i + 1]]);
    const mesh = name.includes('planned')
      ? MeshBuilder.CreateLineSystem(name, { lines: segments }, scene)
      : MeshBuilder.CreateLines(name, { points: bounded }, scene);
    mesh.color = Color3.FromHexString(color);
    mesh.isPickable = false;
    return mesh;
  }
  return {
    update(data: FlightMapTrajectory | null) {
      coast?.dispose();
      planned?.dispose();
      coast = line('pioneer-coast-trajectory', data?.points, '#93e9ea');
      planned = line('pioneer-planned-trajectory', data?.planned, '#ffcf72');
      for (const [key, text, point, color] of [
        ['ship', 'SHIP', data?.ship, '#ffffff'],
        ['apoapsis', 'Ap', data?.apoapsis, '#93e9ea'],
        ['periapsis', 'Pe', data?.periapsis, '#93e9ea'],
        ['impact', '↓', data?.impact, '#ffb484'],
      ] as const) {
        const mesh = markers.get('pioneer-flight-' + key);
        if (!point) {
          mesh?.setEnabled(false);
          continue;
        }
        const active = marker('pioneer-flight-' + key, text, color);
        active.position.copyFrom(vector(point));
        active.setEnabled(true);
      }
    },
    dispose() {
      coast?.dispose();
      planned?.dispose();
      for (const mesh of markers.values()) {
        for (const child of mesh.getChildMeshes()) child.dispose(false, true);
        mesh.dispose(false, true);
      }
      markers.clear();
    },
  };
}
