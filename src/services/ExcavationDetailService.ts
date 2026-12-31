import { Mesh, Scene, VertexData } from '@babylonjs/core';
import { prepareDetails, type ViewResult } from '@/models/terrain/ExcavationView';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';

const states = new WeakMap<Scene, { signature: string; meshes: Map<Mesh, Mesh | undefined> }>();
/** Rebuild only after committed cavity meshes change; no animation-frame generation. */
export function updateExcavationDetails(
  scene: Scene,
  meshes: readonly Mesh[],
  sampleHeight: (x: number, z: number) => number | undefined,
  prepared?: ViewResult
): void {
  const signature = meshes.map((m) => m.uniqueId).join(':');
  const previous = states.get(scene);
  if (!prepared && previous?.signature === signature) return;
  const state = { signature, meshes: previous?.meshes ?? new Map<Mesh, Mesh | undefined>() };
  const live = new Set(meshes);
  for (const [parent, rim] of state.meshes)
    if (!live.has(parent)) {
      rim?.dispose();
      state.meshes.delete(parent);
    }
  states.set(scene, state);
  const details = prepared
    ? meshes.map((m) => prepared.parts[m.metadata.patchKey]?.detail)
    : prepareDetails(
        meshes.map((mesh) => ({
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
        })),
        sampleHeight,
        meshes.map((m) => m.metadata.nativeTerrainOffset)
      );
  meshes.forEach((mesh, i) => {
    const detail = details[i];
    // A partial worker view deliberately leaves distant supported rims intact.
    if (!detail) return;
    state.meshes.get(mesh)?.dispose();
    state.meshes.set(mesh, undefined);
    const { ao, rim: data } = detail;
    if (!prepared) mesh.setVerticesData('tbOcclusion', ao, false, 1);
    if (!data) return;
    const rim = new Mesh(`excavation-rim:${mesh.metadata.patchKey}`, scene),
      vd = new VertexData();
    vd.positions = data.positions;
    vd.indices = data.indices;
    vd.normals = data.normals;
    vd.uvs = data.uvs;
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
    rim.setVerticesData('tbSurfacePosition', data.native, false, 3);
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
    state.meshes.set(mesh, rim);
    const parentDisposal = mesh.onDisposeObservable.addOnce(() => rim.dispose());
    // Replacement disposes rims before their unchanged parent sector unloads.
    // Remove only this rim's listener, safely even during parent notification.
    rim.onDisposeObservable.addOnce(() => mesh.onDisposeObservable.remove(parentDisposal));
  });
}
