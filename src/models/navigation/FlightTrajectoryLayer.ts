import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Vector3,
  VertexBuffer,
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
  // Fixed updatable buffers keep shaders/materials alive between prediction refreshes.
  // Unused vertices collapse onto the last point, producing zero-length segments.
  const maxPoints = 513;
  const coast = MeshBuilder.CreateLines(
    'pioneer-coast-trajectory',
    {
      points: Array.from({ length: maxPoints }, () => Vector3.Zero()),
      updatable: true,
    },
    scene
  );
  const planned = MeshBuilder.CreateLineSystem(
    'pioneer-planned-trajectory',
    {
      lines: Array.from({ length: Math.floor(maxPoints / 2) }, () => [
        Vector3.Zero(),
        Vector3.Zero(),
      ]),
      updatable: true,
    },
    scene
  );
  coast.color = Color3.FromHexString('#93e9ea');
  planned.color = Color3.FromHexString('#ffcf72');
  for (const mesh of [coast, planned]) {
    mesh.isPickable = false;
    mesh.setEnabled(false);
  }
  const coastPositions = new Float32Array(maxPoints * 3);
  const plannedPositions = new Float32Array(Math.floor(maxPoints / 2) * 6);
  let disposed = false;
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
  function line(mesh: Mesh, positions: Float32Array, points: FlightMapVector[] | undefined) {
    if (!points || points.length < 2) {
      mesh.setEnabled(false);
      return;
    }
    const count = Math.min(points.length, maxPoints);
    for (let i = 0; i < positions.length / 3; i++) {
      const point = points[Math.min(i, count - 1)];
      positions[i * 3] = point.x;
      positions[i * 3 + 1] = point.y;
      positions[i * 3 + 2] = point.z;
    }
    mesh.updateVerticesData(VertexBuffer.PositionKind, positions, false, false);
    mesh.refreshBoundingInfo();
    mesh.computeWorldMatrix(true);
    mesh.setEnabled(true);
  }
  return {
    update(data: FlightMapTrajectory | null) {
      if (disposed) return;
      line(coast, coastPositions, data?.points);
      line(planned, plannedPositions, data?.planned);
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
      if (disposed) return;
      disposed = true;
      coast.dispose(false, true);
      planned.dispose(false, true);
      for (const mesh of markers.values()) {
        for (const child of mesh.getChildMeshes()) child.dispose(false, true);
        mesh.dispose(false, true);
      }
      markers.clear();
    },
  };
}
