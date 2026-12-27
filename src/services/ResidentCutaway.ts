import {
  Mesh,
  MeshBuilder,
  VertexData,
  Vector3,
  StandardMaterial,
  Color3,
  type Scene,
  type AbstractMesh,
} from '@babylonjs/core';
import { BAY, cell, floorY } from '@/models/building/FloorPlan';
import type { Interior } from '@/models/building/InteriorLayout';
import { modularTower } from '@/models/building/ModularTower';
import { setCutaway } from '@/models/building/FactoryVisibility';

// Slice only the selected residence. Keep its real collision, crew and door
// nodes alive. Never write to a source buffer shared by other dome instances.
export function openResidence(
  scene: Scene,
  id: string,
  level?: number,
  floor = '',
  preview?: Interior
) {
  const root = scene?.getTransformNodeByName('placed_' + id + '_root');
  if (!root) return;
  // Terrain under an upper deck can rise above the ground-floor datum.
  // Lift only the display slice and its picking plane, never the building.
  let deck = level === undefined ? 0 : floorY(0);
  const terrain = globalThis.terrainManager;
  if (level !== undefined && terrain) {
    const matrix = root.computeWorldMatrix(true);
    for (const [index, room] of [...floor].entries()) {
      if (room === '.') continue;
      const center = cell(index);
      for (const x of [-BAY / 2, 0, BAY / 2])
        for (const z of [-BAY / 2, 0, BAY / 2]) {
          const p = Vector3.TransformCoordinates(
            new Vector3(center.x + x, 0, center.z + z),
            matrix
          );
          const ground = terrain.sampleHeightAtEngine(p.x, p.z);
          if (ground) deck = Math.max(deck, ground.y - p.y + 0.2);
        }
    }
  }
  const meshes: Record<number, AbstractMesh[]> = {};
  const originals: AbstractMesh[] = [],
    visuals: Mesh[] = [],
    paints: StandardMaterial[] = [];
  // The floor designer turns built-in furnishings into individual pieces
  // with safe clearances. Show that exact editable layout before the first
  // commit, without spawning another set of active doors or colliders.
  const draft =
    preview && level !== undefined
      ? modularTower(
          scene,
          'ghost_furniture_' + id,
          { floors: [floor], link: 'bridge', interiors: { 0: preview } },
          true
        )
      : undefined;
  if (draft) {
    for (const source of root.getChildMeshes()) {
      if (!source.isEnabled() || !source.isVisible) continue;
      originals.push(source);
      source.isVisible = false;
    }
    draft.parent = root;
  }
  let disposed = false;
  function slice() {
    if (!root || disposed || root.isDisposed()) return;
    const base = level === undefined ? 0 : floorY(draft ? 0 : level);
    const inverse = root.computeWorldMatrix(true).clone().invert();
    for (const source of (draft ?? root).getChildMeshes()) {
      if (
        !source.isEnabled() ||
        !source.isVisible ||
        !source.geometry ||
        source.metadata?.machineSignal ||
        source.metadata?.domeFurniture ||
        source.metadata?.preview ||
        source.name === 'drone-glow'
      )
        continue;
      const bay = source.metadata?.bayIndex;
      if (level === undefined && bay >= 0) {
        (meshes[bay] ??= []).push(source);
        continue;
      }
      const data = VertexData.ExtractFromGeometry(source.geometry, true, true);
      if (!data.positions || !data.indices) continue;
      data.transform(source.computeWorldMatrix(true).multiply(inverse));
      const pos = data.positions,
        indices = data.indices;
      const kept: number[] = [];
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i],
          b = indices[i + 1],
          c = indices[i + 2];
        const low = Math.min(pos[3 * a + 1], pos[3 * b + 1], pos[3 * c + 1]) - base;
        if ((level === undefined || low >= -0.26) && low < 2.1) kept.push(a, b, c);
      }
      if (!draft) originals.push(source);
      source.isVisible = false;
      if (!kept.length) continue;
      for (let i = 1; i < pos.length; i += 3) pos[i] = Math.min(pos[i] - base, 2.1) + deck;
      data.indices = kept;
      const visual = new Mesh('resident-cutaway', scene);
      data.applyToMesh(visual);
      visual.parent = root;
      visual.isPickable = false;
      visual.material = source.material;
      visual.receiveShadows = true;
      visuals.push(visual);
    }
    const colors: Record<string, string> = {
      L: '#ffd486',
      G: '#62f8ba',
      W: '#6ec6fc',
      B: '#c1a1ff',
    };
    const tint: Record<string, StandardMaterial> = {};
    for (const [index, kit] of [...floor].entries()) {
      if (!colors[kit]) continue;
      if (!tint[kit]) {
        const paint = new StandardMaterial('room-' + kit, scene);
        paint.emissiveColor = Color3.FromHexString(colors[kit]);
        paint.disableLighting = true;
        paint.alpha = 0.24;
        tint[kit] = paint;
        paints.push(paint);
      }
      const { x, z } = cell(index);
      const plate = MeshBuilder.CreateGround('room-tint', { width: 3.8, height: 3.8 }, scene);
      plate.position.set(x, deck + 0.03, z);
      plate.parent = root;
      plate.material = tint[kit];
      plate.isPickable = false;
      meshes[index] = [plate];
      visuals.push(plate);
    }
  }
  if (level === undefined) {
    root.metadata ??= {};
    root.metadata.editingHabitat = true;
    // The habitat LOD observer opens the detailed model before this callback.
    for (let i = 0; i < 4; i++) meshes[i] = [];
    scene.onBeforeRenderObservable.addOnce(slice);
  } else slice();
  // Roof-mounted signals otherwise float above the open room and hide furnishings.
  setCutaway(root, true);
  return {
    deck,
    meshes,
    dispose() {
      if (disposed) return;
      disposed = true;
      setCutaway(root, false);
      if (level === undefined) delete root.metadata.editingHabitat;
      for (const mesh of visuals) mesh.dispose();
      draft?.dispose();
      for (const paint of paints) paint.dispose();
      for (const mesh of originals) if (!mesh.isDisposed()) mesh.isVisible = true;
    },
  };
}
