import {
  AbstractMesh,
  Color3,
  CreateBoxVertexData,
  CreateCylinderVertexData,
  Matrix,
  Mesh,
  Scene,
  PBRMaterial,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { toRaw } from 'vue';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { defaultLayout } from '@/services/CrewRoute';
import { localGrowLight } from './GrowLamps';
import { arrangeHabitat } from './HabitatInterior';
import { createProceduralBuilding } from './ProceduralBuildingBuilder';
import { addEntranceAnchor } from '@/models/navigation/EntranceMarkers';

type Type = 'habitat_dome' | 'commons';
interface Home {
  type: Type;
  root: TransformNode;
  shell: AbstractMesh;
  detail?: AbstractMesh[];
  lastVisible: number;
}

// One opaque, instanced draw per type, with a tinted glass canopy, graduated
// window bands, frame, deck, doorway and the two distinct beacon colours.
function distantShell(scene: Scene, type: Type) {
  const parts: VertexData[] = [];
  const steel = '#536674',
    ceramic = '#f9ead6',
    signal = type === 'commons' ? '#ffab45' : '#78e2ff';
  function add(data: VertexData, color: string, transform: Matrix) {
    const rgb = Color3.FromHexString(color).toLinearSpace();
    const count = (data.positions?.length ?? 0) / 3;
    const colors = new Float32Array(count * 4);
    for (let i = 0; i < colors.length; i += 4) {
      colors[i] = rgb.r;
      colors[i + 1] = rgb.g;
      colors[i + 2] = rgb.b;
      colors[i + 3] = 1;
    }
    data.colors = colors;
    parts.push(data.transform(transform));
  }
  function ring(
    bottom: number,
    top: number,
    lo: number,
    hi: number,
    color: string,
    cap = Mesh.NO_CAP
  ) {
    add(
      CreateCylinderVertexData({
        height: hi - lo,
        diameterBottom: bottom,
        diameterTop: top,
        tessellation: 16,
        cap,
      }),
      color,
      Matrix.Translation(0, (hi + lo) / 2, 0)
    );
  }
  function panel(
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    color: string,
    angle = 0
  ) {
    add(
      CreateBoxVertexData({ width, height, depth }),
      color,
      Matrix.RotationY(angle).setTranslationFromFloats(x, y, z)
    );
  }
  ring(6.22, 6.22, 0, 0.29, steel, Mesh.CAP_ALL);
  ring(6.22, 6.26, 0.29, 0.36, ceramic, Mesh.CAP_END);
  ring(5.6, 5.6, 0.36, 1.26, '#566f90');
  ring(5.6, 5.6, 1.26, 1.37, steel);
  ring(5.6, 5.138, 1.37, 2.4, '#7297b6');
  ring(5.138, 5.076, 2.4, 2.48, steel);
  ring(5.076, 3.98, 2.48, 3.29, '#8daec8');
  ring(3.98, 2.6, 3.29, 3.8, '#a6bfd6');
  ring(2.6, 1.42, 3.8, 4.03, '#b7d3e4');
  ring(1.54, 1.35, 4, 4.14, steel, Mesh.CAP_ALL);
  const size = type === 'commons' ? 1.18 : 0.74;
  ring(size, size, 4.14, 4.24, signal);
  ring(size, size - 0.06, 4.24, 4.31, ceramic, Mesh.CAP_END);
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) * Math.PI) / 4;
    const x = Math.sin(a),
      z = Math.cos(a);
    // Narrow rib strips follow the glass profile to the lantern. Reuse one
    // outward-facing ribbon per arch rather than the walk-up model's tubes.
    const rib = new VertexData();
    const positions: number[] = [],
      indices: number[] = [],
      uvs: number[] = [];
    for (const [height, radius] of [
      [0.35, 2.8],
      [1.37, 2.8],
      [2.4, 2.569],
      [2.48, 2.538],
      [3.29, 1.99],
      [3.8, 1.3],
      [4.04, 0.71],
    ]) {
      const n = positions.length / 3;
      positions.push(-0.053, height, radius + 0.018, 0.053, height, radius + 0.018);
      uvs.push(0, height, 1, height);
      if (n) indices.push(n - 2, n, n - 1, n - 1, n, n + 1);
    }
    rib.positions = positions;
    rib.uvs = uvs;
    rib.indices = indices;
    rib.normals = [];
    VertexData.ComputeNormals(positions, indices, rib.normals);
    add(rib, ceramic, Matrix.RotationY(a));
    panel(2.8 * x, 0.839, 2.8 * z, 0.79, 0.088, 0.086, i % 3 ? signal : '#9993d9', a);
    const bay = a + Math.PI / 8;
    if (i !== 7) {
      const bx = Math.sin(bay),
        bz = Math.cos(bay);
      panel(2.734 * bx, 1.735, 2.734 * bz, 1.34, 0.44, 0.078, i % 3 ? '#8fb3cd' : '#ffe0ad', bay);
      panel(2.755 * bx, 1.985, 2.755 * bz, 1.512, 0.065, 0.088, ceramic, bay);
    }
  }
  panel(0, 1.31, 2.82, 1.88, 2.62, 1.42, ceramic);
  panel(0, 1.29, 3.543, 1.52, 2.25, 0.036, '#243646');
  panel(0, 2.49, 3.545, 1.33, 0.088, 0.052, signal);
  const source = new Mesh(type + ' glazed shell', scene);
  parts[0].merge(parts.slice(1)).applyToMesh(source);
  const glass = new PBRMaterial(type + ' distant glazing', scene);
  glass.metallic = 0.23;
  glass.roughness = 0.34;
  glass.emissiveColor = new Color3(0.038, 0.055, 0.079);
  detailSurface(glass, 'cladding');
  source.material = glass;
  source.isVisible = false;
  source.isPickable = false;
  source.receiveShadows = true;
  return source;
}

interface Template {
  shell: Mesh;
  interior?: TransformNode;
}
class Habitats {
  readonly homes = new Map<string, Home>();
  private models = new Map<Type, Template>();

  constructor(private scene: Scene) {
    scene.onBeforeRenderObservable.add(() => this.update());
  }

  place(type: Type, prefix: string) {
    let template = this.models.get(type);
    if (!template) {
      template = { shell: distantShell(this.scene, type) };
      this.models.set(type, template);
    }
    const root = new TransformNode(prefix + '_root', this.scene);
    const shell = template.shell.createInstance(prefix + '_glazed');
    shell.parent = root;
    shell.metadata = { glazedHabitat: true };
    root.metadata = { modelSource: 'procedural', habitatLOD: true };
    addEntranceAnchor(
      root,
      prefix,
      { x: 0, y: 0.36, z: 3.54 },
      type === 'commons' ? 'Commons entrance' : 'Habitat entrance'
    );
    const id = prefix.slice('placed_'.length);
    const home: Home = { root, type, shell, lastVisible: 0 };
    this.homes.set(id, home);
    root.onDisposeObservable.addOnce(() => {
      if (this.homes.get(id) === home) this.homes.delete(id);
      this.unregister(home);
    });
    return root;
  }

  private update() {
    const camera = this.scene.activeCamera;
    if (!camera || !this.homes.size) return;
    const now = performance.now();
    // Larger scaling divisors submit fewer pixels. Keep the transition at
    // approximately the same projected size on Low, Balanced and High.
    const enter = 24 / Math.max(1, this.scene.getEngine().getHardwareScalingLevel());
    const eye = camera.parent ? camera.globalPosition : camera.position;
    for (const home of this.homes.values()) {
      const { root, shell, detail } = home;
      if (!root.isEnabled()) continue;
      const distance = Vector3.DistanceSquared(root.position, eye);
      const limit = detail ? enter + 5 : enter;
      let visible = root.metadata?.editingHabitat === true || distance <= 12 * 12;
      if (!visible && distance <= limit * limit) {
        shell.computeWorldMatrix();
        visible = camera.isInFrustum(shell);
      }
      if (visible) {
        home.lastVisible = now;
        if (!detail) this.open(home);
      } else if (detail && (distance > limit * limit || now - home.lastVisible > 850))
        this.close(home);
    }
  }

  private open(home: Home) {
    const template = this.models.get(home.type);
    if (!template) return;
    if (!template.interior) {
      const model = createProceduralBuilding(home.type, 'template_' + home.type, this.scene);
      template.interior = model;
      for (const mesh of model.getChildMeshes()) {
        mesh.isVisible = false;
        mesh.isPickable = false;
        mesh.receiveShadows = true;
      }
    }
    const meshes: AbstractMesh[] = [];
    const { root, shell } = home;
    for (const source of template.interior.getChildMeshes()) {
      if (!(source instanceof Mesh)) continue;
      const name = source.name.replace(
        template.interior.name.replace(/_root$/, ''),
        root.name.replace(/_root$/, '')
      );
      // Separate transparent windows for depth sorting. Opaque surfaces, fixtures
      // and bay furnishings share geometry, material and hardware instance draws.
      const mesh =
        source.material && (source.material.alpha < 1 || source.material.metadata?.growLamp)
          ? source.clone(name, root, true)
          : source.createInstance(name);
      mesh.parent = root;
      localGrowLight(root, mesh);
      mesh.metadata = { ...source.metadata, ...root.metadata };
      mesh.isVisible = true;
      mesh.checkCollisions = true;
      mesh.isPickable = true;
      mesh.computeWorldMatrix(true);
      registerObjectShadow(mesh);
      meshes.push(mesh);
    }
    home.detail = meshes;
    arrangeHabitat(root, root.metadata.habitatLayout ?? defaultLayout);
    globalThis.collisions?.appendCollisionByMeshes(meshes, true);
    shell.setEnabled(false);
    shell.isVisible = shell.checkCollisions = shell.isPickable = false;
  }

  private close(home: Home) {
    this.unregister(home, true);
    for (const mesh of home.detail ?? []) mesh.dispose(false, false);
    home.detail = undefined;
    home.shell.setEnabled(true);
    home.shell.isVisible = home.shell.checkCollisions = home.shell.isPickable = true;
    home.shell.computeWorldMatrix(true);
  }

  private unregister(home: Home, keepShell = false) {
    const collisions = globalThis.collisions?.listCollisions;
    if (!collisions) return;
    const retired = new Set(home.detail);
    if (!keepShell) retired.add(home.shell);
    let count = 0;
    for (const mesh of collisions) {
      if (retired.has(toRaw(mesh))) continue;
      if (collisions[count] !== mesh) collisions[count] = mesh;
      count++;
    }
    collisions.length = count;
  }
}

const libraries = new WeakMap<Scene, Habitats>();
export function createPlacedHabitat(scene: Scene, type: Type, prefix: string) {
  const key = toRaw(scene);
  let library = libraries.get(key);
  if (!library) {
    library = new Habitats(key);
    libraries.set(key, library);
    key.onDisposeObservable.addOnce(() => libraries.delete(key));
  }
  return library.place(type, prefix);
}

export function isHabitatGlazed(scene: Scene, id: string): boolean {
  const home = libraries.get(toRaw(scene))?.homes.get(id);
  return !!home && !home.detail;
}
