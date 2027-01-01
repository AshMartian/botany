import { isFactoryShell } from '@/models/building/Arcology';
import type { FloorPoint } from '@/models/building/FactoryLayout';
import { setCutaway } from '@/models/building/FactoryVisibility';
import {
  Color3,
  Mesh,
  SelectionOutlineLayer,
  ShaderMaterial,
  Constants,
  VertexData,
  type AbstractMesh,
  type Observer,
  type Scene,
} from '@babylonjs/core';
import { toRaw } from 'vue';

function overlay(source: AbstractMesh, name: string) {
  const mesh = new Mesh(name, source.getScene());
  mesh.parent = source;
  mesh.isPickable = false;
  mesh.checkCollisions = false;
  return mesh;
}

// Draw one edge around the union of the shell, glazing and moving parts.
// A single selection ID fits a byte. Avoid a second depth pass over the
// whole colony and keep the silhouette legible behind foreground equipment.
function outlineSite(scene: Scene, id: string, meshes: AbstractMesh[]) {
  const layer = new SelectionOutlineLayer('drone-outline', scene, {
    useDepthOcclusion: false,
    mainTextureType: Constants.TEXTURETYPE_UNSIGNED_BYTE,
    outlineMethod: Constants.OUTLINELAYER_SAMPLING_OCTADIRECTIONAL,
  });
  layer.outlineColor = new Color3(0.25, 0.93, 1);
  layer.outlineThickness = 1;
  layer.addSelection(meshes);

  // A selected site can replace its model during an upgrade or completion.
  // Coalesce all of its newly added parts into one group before drawing.
  let refresh: Observer<Scene> | null = null;
  const additions = scene.onNewMeshAddedObservable.add((mesh) => {
    if (refresh || !sitePart(mesh, id) || layer.hasMesh(mesh)) return;
    refresh = scene.onBeforeRenderObservable.addOnce(() => {
      refresh = null;
      layer.clearSelection();
      layer.addSelection(scene.meshes.filter((m) => sitePart(m, id)));
    });
  });
  return () => {
    scene.onNewMeshAddedObservable.remove(additions);
    scene.onBeforeRenderObservable.remove(refresh);
    layer.dispose();
  };
}

function sitePart(m: AbstractMesh, id: string) {
  return m.metadata?.buildingId === id && !m.metadata.surveyAim && !!m.geometry && !m.isDisposed();
}

// Routes and isolated interior parts retain their local, depth-tested cues.
export function droneGlow(
  scene: Scene,
  id: string,
  bay?: number,
  path?: FloorPoint[],
  targets?: readonly AbstractMesh[]
) {
  scene = toRaw(scene);
  const wholeSite = !targets && !path && bay === undefined;
  const meshes = (targets ?? scene.meshes).filter((m) => {
    // Let the outline pass handle visibility as LOD changes at runtime.
    if (wholeSite && m.metadata?.buildingId === id) return sitePart(m, id);
    return (
      (targets || m.metadata?.buildingId === id || m.metadata?.siteLineId === id) &&
      m.isVisible &&
      m.isEnabled() &&
      m.geometry &&
      (!path || m.metadata?.internalConveyor) &&
      (bay === undefined || m.metadata?.factoryBay === bay)
    );
  });
  if (!meshes.length) return;
  if (wholeSite && meshes.some((m) => m.metadata?.buildingId === id))
    return outlineSite(scene, id, meshes);

  const material = new ShaderMaterial(
    'drone-rim',
    scene,
    {
      vertexSource: `precision highp float;
    attribute vec3 position,normal;
    uniform mat4 worldViewProjection,worldView;
    varying float glow;
    #ifdef BELT
    varying vec2 floorPosition;
    #endif
    void main(){
      #ifdef BELT
      floorPosition=position.xz;
      #endif
      vec3 n=normalize(mat3(worldView)*normal);
      vec3 v=normalize((worldView*vec4(position,1.)).xyz);
      glow=.11+.59*pow(max(0.,1.-abs(dot(v,n))),2.);
      gl_Position=worldViewProjection*vec4(position,1.);
    }`,
      fragmentSource: `precision highp float;
    varying float glow;
    #ifdef BELT
    varying vec2 floorPosition;
    uniform vec4 spans[5];
    #endif
    void main(){
      #ifdef BELT
      float d=1000.;
      for(int i=0;i<5;i++){
        vec4 span=spans[i];
        d=min(d,length(floorPosition-clamp(floorPosition,span.xy,span.zw)));
      }
      if(d>.39) discard;
      gl_FragColor=vec4(.12,1.,.84,.4+glow);
      #else
      gl_FragColor=vec4(.12,.89,1.,glow);
      #endif
    }`,
    },
    {
      attributes: ['position', 'normal'],
      uniforms: ['worldViewProjection', 'worldView', ...(path ? ['spans'] : [])],
      defines: path ? ['#define BELT'] : [],
      needAlphaBlending: true,
    }
  );
  if (path) {
    // The joined conveyor frame is one mesh. Mask the glow to the two
    // spurs, two trunks and one rear crossing of the selected route.
    const spans = path.slice(1).flatMap((p, i) => {
      const q = path[i];
      return [Math.min(p.x, q.x), Math.min(p.z, q.z), Math.max(p.x, q.x), Math.max(p.z, q.z)];
    });
    while (spans.length < 20) spans.push(100, 100, 100, 100);
    material.setArray4('spans', spans);
  }
  material.alphaMode = Constants.ALPHA_ADD;
  material.disableDepthWrite = true;
  material.zOffset = -2;
  const pass = meshes.map((m) => {
    const mesh = overlay(m, 'drone-glow');
    m.geometry?.applyToMesh(mesh);
    mesh.material = material;
    return mesh;
  });
  return () => {
    for (const mesh of pass) mesh.dispose();
    material.dispose();
  };
}

// Shells batch the slab, walls and roof by finish. Keep low triangles on
// temporary visual meshes. Original colliders, lights and other sites stay live.
export function openFactoryRoof(scene: Scene, id: string) {
  const root = toRaw(scene).getTransformNodeByName('placed_' + id + '_root');
  if (root) setCutaway(root, true);
  const captured = new Map<AbstractMesh, Mesh | undefined>();
  let closed = false;
  const capture = () => {
    if (closed) return;
    const shell = toRaw(scene).meshes.filter(
      (m) =>
        m.metadata?.buildingId === id &&
        isFactoryShell(m) &&
        !captured.has(m) &&
        m.isVisible &&
        m.geometry
    );
    shell.forEach((m) => {
      captured.set(m, undefined);
      if (!m.geometry) return;
      const data = VertexData.ExtractFromGeometry(m.geometry, true, true);
      const indices = data.indices,
        xyz = data.positions;
      if (!indices || !xyz) return;
      const kept: number[] = [];
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i],
          b = indices[i + 1],
          c = indices[i + 2];
        if (Math.max(xyz[3 * a + 1], xyz[3 * b + 1], xyz[3 * c + 1]) < 2.75) kept.push(a, b, c);
      }
      m.isVisible = false;
      if (!kept.length) return;
      data.indices = kept;
      const mesh = overlay(m, 'drone-cutaway');
      data.applyToMesh(mesh);
      mesh.material = m.material;
      mesh.receiveShadows = true;
      captured.set(m, mesh);
    });
  };
  capture();
  // Expansion replaces the shell while this view stays open. Observe new
  // instances after their parent and building metadata have been assigned.
  const observer = toRaw(scene).onNewMeshAddedObservable.add(() => queueMicrotask(capture));

  return () => {
    closed = true;
    toRaw(scene).onNewMeshAddedObservable.remove(observer);
    if (root) setCutaway(root, false);
    for (const [m, mesh] of captured) {
      mesh?.dispose();
      if (!m.isDisposed()) m.isVisible = true;
    }
  };
}
