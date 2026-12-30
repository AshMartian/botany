import { Mesh, Scene, VertexData } from '@babylonjs/core';
import {
  buildRimGeometry,
  excavationRimSupport,
  surfaceOcclusion,
  type DetailSurface,
} from '@/models/terrain/ExcavationDetail';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';

const states = new WeakMap<Scene, { signature: string; meshes: Mesh[] }>();
/** Rebuild only after committed cavity meshes change; no animation-frame generation. */
export function updateExcavationDetails(
  scene: Scene,
  meshes: readonly Mesh[],
  sampleHeight: (x: number, z: number) => number | undefined
): void {
  const signature = meshes.map((m) => m.uniqueId).join(':');
  const previous = states.get(scene);
  if (previous?.signature === signature) return;
  for (const mesh of previous?.meshes ?? []) mesh.dispose();
  const state = { signature, meshes: [] as Mesh[] };
  states.set(scene, state);
  const surfaces: DetailSurface[] = meshes.map((mesh) => ({
    positions: mesh.getVerticesData('position')!,
    indices: mesh.getIndices()!,
    normals: mesh.getVerticesData('normal')!,
    depths: mesh.getVerticesData('tbCutDepth')!,
    origin: { x: mesh.position.x, y: mesh.position.y, z: mesh.position.z },
    seedOrigin: {
      x:
        mesh.metadata.volumeFrame === 'raster'
          ? ((mesh.metadata.volumeOriginX % 18432) + 18432) % 18432
          : mesh.metadata.volumeOriginX,
      z: mesh.metadata.volumeOriginZ,
    },
    width: mesh.metadata.volumeWidth,
    depth: mesh.metadata.volumeDepth,
  }));
  const ao = surfaceOcclusion(surfaces, sampleHeight);
  const support = excavationRimSupport(surfaces, sampleHeight);
  meshes.forEach((mesh, i) => {
    mesh.setVerticesData('tbOcclusion', ao[i], false, 1);
    const data = buildRimGeometry(surfaces[i], support);
    if (!data.segments) return;
    const rim = new Mesh(`excavation-rim:${mesh.metadata.patchKey}`, scene),
      vd = new VertexData();
    vd.positions = data.positions;
    vd.indices = data.indices;
    const normals: number[] = [];
    VertexData.ComputeNormals(data.positions, data.indices, normals);
    vd.normals = normals;
    vd.uvs = data.positions.flatMap((v, index) =>
      index % 3 === 0 ? [v / 4, data.positions[index + 2] / 4] : []
    );
    vd.applyToMesh(rim);
    rim.setVerticesData(
      'tbCutDepth',
      new Float32Array(data.positions.length / 3).fill(0.4),
      false,
      1
    );
    rim.setVerticesData(
      'tbOreWeights',
      new Float32Array((data.positions.length / 3) * 2),
      false,
      2
    );
    rim.setVerticesData('tbOcclusion', data.occlusion, false, 1);
    const native = Float32Array.from(data.positions);
    const offset = mesh.metadata.nativeTerrainOffset;
    for (let i = 0; i < native.length; i += 3) {
      native[i] += offset.x;
      native[i + 1] += offset.y;
      native[i + 2] += offset.z;
    }
    rim.setVerticesData('tbSurfacePosition', native, false, 3);
    rim.parent = mesh;
    rim.material = mesh.material;
    rim.isPickable = false;
    rim.checkCollisions = false;
    rim.receiveShadows = true;
    rim.metadata = {
      presentationOnly: true,
      excavationDetail: true,
      nativeTerrainOffset: { ...mesh.metadata.nativeTerrainOffset },
      rocks: data.rocks,
      segments: data.segments,
    };
    registerObjectShadow(rim, true);
    state.meshes.push(rim);
    const parentDisposal = mesh.onDisposeObservable.addOnce(() => rim.dispose());
    // Replacement disposes rims before their unchanged parent sector unloads.
    // Remove only this rim's listener, safely even during parent notification.
    rim.onDisposeObservable.addOnce(() => mesh.onDisposeObservable.remove(parentDisposal));
  });
}
