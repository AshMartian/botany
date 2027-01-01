import { siteBoundary, boundaryOutline } from '@/models/building/StructureBoundaries';
import type { ProductionState } from '@/models/machines/Production';
import { plannedRuns } from './PlannedRuns';
import { useBuildingStore } from '@/stores/buildingStore';
import {
  AbstractMesh,
  Color3,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  Plane,
  Quaternion,
  Scene,
  ShaderMaterial,
  Vector3,
  type Material,
} from '@babylonjs/core';
import { toRaw } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { createBuildingModel } from '@/models/building/BuildingModel';
import { localBuilding, progressOf, workRadius, type Worksite } from '@/models/machines/Worksite';
import WorldManager from '@/models/terrain/WorldManager';
import { useProductionStore } from '@/stores/productionStore';
import { activePlacement } from './BuildingPlacementService';

// The survey grid is in world metres. Reveal the actual model from the
// ground up on a diagonal so progress is visible from overhead too.
const vertexSource = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
uniform mat4 world;
uniform mat4 worldViewProjection;
varying vec3 vPos;
varying vec3 vNormal;
void main(){
  vPos=(world*vec4(position,1.)).xyz;
  vNormal=normalize(mat3(world)*normal);
  gl_Position=worldViewProjection*vec4(position,1.);
}`;
const fragmentSource = `
precision highp float;
varying vec3 vPos;
varying vec3 vNormal;
uniform vec3 eye;
uniform float level;
uniform vec3 axis;
void main(){
  vec3 n=normalize(vNormal);
  float rim=1.-abs(dot(n,normalize(eye-vPos)));
  float surface=.52+.48*abs(dot(n,normalize(vec3(.4,.8,.3))));
  float plane=dot(vPos,axis)-level;
  vec3 bands=abs(fract(vPos*2.+.5)-.5);
  vec3 grid=smoothstep(vec3(.01),vec3(.044),bands)+abs(n);
  float edge=1.-min(1.,min(grid.x,min(grid.y,grid.z)));
  vec3 tint=mix(vec3(.035,.46,.67),vec3(.37,.99,1.),max(edge,rim));
  float alpha=.18+rim*.42+edge*.26;
  #ifdef SECTION
    if (plane < -.035) discard;
  #else
    if(plane<0.){ tint=vec3(.53,.72,.76);alpha=1.; }
  #endif
  if(abs(plane)<.035){ tint=vec3(1.,.72,.23);alpha=1.; }
  gl_FragColor=vec4(tint*surface,alpha);
}`;

export async function showWorksite(scene: Scene, site: Worksite) {
  const b = site.building;
  const source = BuildRegistry.getById(b.blueprintId);
  if (!source) throw Error('Missing design');
  const radius = workRadius(b);
  const root = await createBuildingModel(
    {
      ...source,
      floorPlan: b.floorPlan,
      foundationFootprint: b.foundationFootprint,
      footprintRadius: radius,
    },
    'ghost_survey_' + b.id,
    scene
  );
  if (scene.isDisposed) {
    root.dispose();
    return;
  }
  const { x, y, z, w } = b.rotation;
  root.rotationQuaternion = new Quaternion(x, y, z, w);
  root.computeWorldMatrix(true);
  const scan = (section: boolean) => {
    const mat = new ShaderMaterial(
      'construction-scan',
      scene,
      { vertexSource, fragmentSource },
      {
        attributes: ['position', 'normal'],
        uniforms: ['world', 'worldViewProjection', 'level', 'axis', 'eye'],
        defines: section ? ['#define SECTION'] : [],
        needAlphaBlending: true,
      }
    );
    mat.needDepthPrePass = true;
    return mat;
  };
  const holo = scan(false),
    slice = scan(true);
  type Part = {
    mesh: AbstractMesh;
    bottom: number;
    top: number;
    material: Material | null;
    built?: Mesh;
  };
  const parts: Part[] = [];
  const axis = new Vector3(1, 0.72, 0)
    .normalize()
    .applyRotationQuaternionInPlace(root.rotationQuaternion);
  holo.setVector3('axis', axis);
  slice.setVector3('axis', axis);
  const plane = new Plane(axis.x, axis.y, axis.z, 0);
  const finishes = new Map<Material, Material>();
  // A material batch may span the entire building. Share its vertex buffers
  // and clip its real finish against the complementary hologram in that case.
  function cut(part: Part) {
    if (part.built) return part.built;
    const { mesh, material } = part;
    if (!material || material instanceof MultiMaterial || !(mesh instanceof Mesh)) return;
    let finish = finishes.get(material);
    if (!finish) {
      const copy = material.clone('installed_' + material.name);
      if (!copy) return;
      copy.clipPlane = plane;
      finish = copy;
      finishes.set(material, finish);
    }
    const built = mesh.clone('installed_' + mesh.name, mesh.parent, true, false);
    built.isPickable = false;
    built.checkCollisions = false;
    built.material = finish;
    part.built = built;
    return built;
  }
  let start = Infinity,
    end = -Infinity;
  for (const mesh of [
    ...(root instanceof AbstractMesh ? [root] : []),
    ...root.getChildMeshes(false),
  ]) {
    mesh.isPickable = false;
    mesh.checkCollisions = false;
    mesh.metadata = { buildingId: b.id, worksite: true };
    if (!mesh.getTotalVertices()) continue;
    mesh.computeWorldMatrix(true);
    const box = mesh.getBoundingInfo().boundingBox;
    const points = box.vectorsWorld.map((p) => Vector3.Dot(p, axis));
    const top = Math.max(...points);
    start = Math.min(start, ...points);
    end = Math.max(end, top);
    parts.push({ mesh, bottom: Math.min(...points), top, material: mesh.material });
    mesh.material = slice;
  }
  const boundary = siteBoundary(
    { ...b, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } },
    { units: {} } as ProductionState,
    { x: 0, z: 0 }
  );
  const contours = boundary.contours ?? [boundaryOutline(boundary)];
  const rims = contours.map((vertices) =>
    MeshBuilder.CreateDashedLines(
      'site-outline',
      {
        points: [...vertices, vertices[0]].map((p) => new Vector3(p.x, 0.13, p.z)),
        dashNb: 56,
        dashSize: 5,
        gapSize: 2,
      },
      scene
    )
  );
  const rim = rims[0];
  for (const part of rims.slice(1)) part.parent = rim;
  // Bridge the air beneath the tilted solar rack. This pick-only mesh shares the
  // worksite transform and lifetime and never participates in physics or drawing.
  if (b.blueprintId === 'solar_array_01') {
    const aim = MeshBuilder.CreateBox(
      'site-solar-aim',
      { width: 3.05, depth: 1.58, height: 1.88 },
      scene
    );
    aim.parent = root;
    aim.position.y = 0.96;
    aim.isVisible = aim.isPickable = aim.checkCollisions = false;
    aim.metadata = { buildingId: b.id, worksite: true, surveyAim: true };
  }
  for (const part of rims) {
    part.color = new Color3(0.33, 0.97, 1);
    part.isPickable = false;
  }
  rim.parent = root;
  rim.isPickable = false;
  root.onDisposeObservable.addOnce(() => {
    holo.dispose();
    slice.dispose();
    for (const finish of finishes.values()) finish.dispose(false, false);
  });
  let last = -1;
  return {
    update(current: Worksite) {
      const position = localBuilding(current, WorldManager.getSpatialOrigin()).position;
      root.position.copyFromFloats(position.x, position.y, position.z);
      const { x, y, z, w } = current.building.rotation;
      const rotation = root.rotationQuaternion;
      if (rotation && !rotation.equalsToFloats(x, y, z, w)) {
        rotation.copyFromFloats(x, y, z, w);
        // The cutaway and completed section must turn with the model, even at fixed progress.
        axis.set(1, 0.72, 0).normalize().applyRotationQuaternionInPlace(rotation);
        plane.normal.copyFrom(axis);
        holo.setVector3('axis', axis);
        slice.setVector3('axis', axis);
      }
      const { fraction } = progressOf(current);
      const level = fraction === 0 ? start - 0.05 : start + (end - start) * fraction;
      plane.d = -(Vector3.Dot(root.position, axis) + level);
      for (const mat of [holo, slice]) {
        if (scene.activeCamera) mat.setVector3('eye', scene.activeCamera.globalPosition);
        mat.setFloat('level', -plane.d);
      }
      if (last === fraction) return;
      last = fraction;
      for (const part of parts) {
        const complete = level >= part.top;
        const split = !complete && level > part.bottom && cut(part);
        if (part.built) part.built.setEnabled(!!split);
        part.mesh.material =
          complete && part.material ? part.material : split || level <= part.bottom ? slice : holo;
      }
    },
    dispose() {
      root.dispose(false, false);
    },
  };
}

export function startWorksites(scene: Scene) {
  const store = useProductionStore(),
    buildings = useBuildingStore(),
    drawRuns = plannedRuns(scene);
  type Display = NonNullable<Awaited<ReturnType<typeof showWorksite>>>;
  const displays = new Map<string, { display?: Display }>();
  const saving = new Set<string>();
  let elapsed = 0,
    draw = 0;
  scene.onBeforeRenderObservable.add(() => {
    const sites = toRaw(store.data).worksites;
    if (!sites && !displays.size && !store.data.lineSites) return;
    draw += scene.getEngine().getDeltaTime();
    if (draw < 100) return;
    elapsed += draw;
    draw = 0;
    const check = elapsed >= 500;
    if (check) {
      elapsed = 0;
      drawRuns(toRaw(store.data), toRaw(buildings.placedBuildings));
    }
    for (const [id, record] of displays)
      if (!sites?.[id]) {
        record.display?.dispose();
        displays.delete(id);
        delete store.siteMessages[id];
        delete store.siteGround[id];
      }
    if (!sites) return;
    for (const [id, site] of Object.entries(sites)) {
      const position = localBuilding(site, WorldManager.getSpatialOrigin()).position;
      if (!window.terrainManager?.sampleHeightAtEngine(position.x, position.z)) {
        displays.get(id)?.display?.dispose();
        displays.delete(id);
        delete store.siteGround[id];
        store.siteMessages[id] = 'Return to site';
        continue;
      }
      let entry = displays.get(id);
      if (!entry) {
        entry = {};
        displays.set(id, entry);
        void showWorksite(scene, site)
          .then((display) => {
            if (displays.get(id) !== entry) {
              display?.dispose();
              return;
            }
            if (entry) entry.display = display;
            display?.update(site);
          })
          .catch(() => {
            store.siteMessages[id] = 'Preview unavailable';
          });
      }
      entry.display?.update(site);
      const placement = activePlacement();
      if (
        check &&
        placement &&
        buildings.worldBuild?.moving?.id !== id &&
        progressOf(site).complete &&
        !store.busy &&
        !saving.has(id)
      ) {
        saving.add(id);
        void placement
          .finishSite(site)
          .then((reason) => {
            if (typeof reason === 'string') {
              delete store.siteGround[id];
              store.siteMessages[id] = reason;
            } else {
              const last = store.siteGround[id];
              if (last?.extra !== reason.extra || last.levelY !== reason.levelY)
                store.siteGround[id] = reason;
              store.siteMessages[id] = 'Level ground · ' + reason.extra + ' more Regolith';
            }
          })
          .catch(() => {
            delete store.siteGround[id];
            store.siteMessages[id] = 'Save failed · retrying';
          })
          .finally(() => saving.delete(id));
      }
    }
  });
  scene.onDisposeObservable.addOnce(() => {
    for (const record of displays.values()) record.display?.dispose();
    displays.clear();
  });
}
