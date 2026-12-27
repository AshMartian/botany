<template><span hidden aria-hidden="true"></span></template>
<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue';
import {
  CreateLines,
  CreateBox,
  CreateCylinder,
  Mesh,
  Color3,
  StandardMaterial,
  Vector3,
  type LinesMesh,
  type Scene,
} from '@babylonjs/core';
import { useSurveyToolStore, surveyFoot } from '@/stores/surveyToolStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { activeOreFrame, engineToOre, orePointToEngine } from '@/models/terrain/OreCoordinates';
import {
  scannerFootprint,
  scoutPosition,
  type SurveyFootprint,
} from '@/models/terrain/SurveyEquipment';
import { centerViewRay } from '@/models/scene/ViewRay';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
const survey = useSurveyToolStore(),
  inv = useInventoryStore(),
  production = useProductionStore();
let timer: ReturnType<typeof setInterval> | undefined,
  scene: Scene | undefined,
  ring: LinesMesh | undefined,
  waterRing: LinesMesh | undefined;
const drones = new Map<string, Mesh>();
let material: StandardMaterial | undefined;
function clear() {
  ring?.dispose();
  waterRing?.dispose();
  ring = waterRing = undefined;
  for (const m of drones.values()) m.dispose();
  drones.clear();
  material?.dispose();
  material = undefined;
}
function outline(fp: SurveyFootprint, previous: LinesMesh | undefined, water = false) {
  const points: Vector3[] = [];
  const angle = Math.atan2(fp.direction?.x ?? 0, fp.direction?.z ?? 1),
    half = ((fp.angleDegrees ?? 360) * Math.PI) / 360;
  if (fp.kind === 'cone') points.push(orePointToEngine(fp.origin));
  for (let i = 0; i <= 48; i++) {
    const a = angle - half + (2 * half * i) / 48;
    const p = orePointToEngine({
      ...fp.origin,
      x: fp.origin.x + Math.sin(a) * fp.radius,
      z: fp.origin.z + Math.cos(a) * fp.radius,
    });
    p.y = (window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? p.y) + 0.08;
    points.push(p);
  }
  if (fp.kind === 'cone') points.push(points[0].clone());
  const mesh = CreateLines(
    water ? 'Water survey coverage' : 'Scanner coverage',
    { points, instance: previous, updatable: true },
    scene
  );
  mesh.color = water
    ? new Color3(0.4, 0.65, 1)
    : survey.busy
      ? new Color3(1, 0.8, 0.3)
      : new Color3(0.4, 1, 0.84);
  mesh.isPickable = false;
  mesh.isVisible = true;
  return mesh;
}
function scoutMesh(id: string) {
  if (!scene) return;
  material ??= new StandardMaterial('Survey scout alloy', scene);
  material.diffuseColor = new Color3(0.28, 0.46, 0.5);
  material.specularColor = new Color3(0.6, 0.75, 0.8);
  const parts: Mesh[] = [];
  const body = CreateBox('scout-body', { width: 0.5, height: 0.15, depth: 0.35 }, scene);
  parts.push(body);
  for (const x of [-0.36, 0.36])
    for (const z of [-0.3, 0.3]) {
      const rotor = CreateCylinder(
        'scout-rotor',
        { height: 0.035, diameter: 0.35, tessellation: 12 },
        scene
      );
      rotor.position.set(x, 0, z);
      parts.push(rotor);
      const arm = CreateBox('scout-arm', { width: 0.04, height: 0.05, depth: 0.7 }, scene);
      arm.position.x = x;
      parts.push(arm);
    }
  const mesh = Mesh.MergeMeshes(parts, true, true);
  if (!mesh) return;
  mesh.name = 'Survey scout ' + id;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.metadata = { surveyScoutId: id };
  drones.set(id, mesh);
  return mesh;
}
function update() {
  const live = window.scene;
  if (!live || live.isDisposed) return;
  if (scene !== live) {
    clear();
    scene = live;
  }
  const foot = surveyFoot(),
    camera = scene.activeCamera,
    hand = inv.loadout.hand?.id;
  if (!foot || !camera) return;
  const origin = engineToOre(foot),
    forward = engineToOre(foot.add(camera.getForwardRay().direction)).subtract(origin);
  const active = !isGameplayInputBlocked() && (hand === 'scanner' || hand === 'survey_controller');
  survey.target = null;
  if (active && hand === 'scanner') {
    // Looking vertically uses the suit's horizontal heading, rather than an invalid cone.
    if (Math.hypot(forward.x, forward.z) < 0.01) forward.set(0, 0, 1);
    const fp = scannerFootprint(
      survey.mode,
      { x: origin.x, y: origin.y, z: origin.z },
      { x: forward.x, z: forward.z },
      activeOreFrame()
    );
    survey.preview = fp;
    ring = outline(fp, ring);
    if (fp.kind === 'circle' && survey.waterRadius > 24)
      waterRing = outline({ ...fp, radius: survey.waterRadius }, waterRing, true);
    else if (waterRing) waterRing.isVisible = false;
  } else if (active && hand === 'survey_controller') {
    const hit = pickWorldRay(scene, centerViewRay(camera, 72), (mesh) => mesh.isPickable);
    if (
      hit?.hit &&
      hit.pickedPoint &&
      (hit.pickedMesh?.metadata?.isTerrainChunk || hit.pickedMesh?.metadata?.volumetricTerrain)
    ) {
      const target = engineToOre(hit.pickedPoint);
      if (Vector3.Distance(origin, target) <= 72) {
        survey.target = { x: target.x, y: target.y, z: target.z };
        ring = outline(
          { kind: 'circle', origin: target, radius: 36, frame: activeOreFrame() },
          ring
        );
      } else if (ring) ring.isVisible = false;
    } else if (ring) ring.isVisible = false;
    if (waterRing) waterRing.isVisible = false;
  } else {
    if (ring) ring.isVisible = false;
    if (waterRing) waterRing.isVisible = false;
    survey.preview = null;
  }
  const visible = new Set<string>();
  for (const [id, device] of Object.entries(production.data.surveyEquipment?.devices ?? {})) {
    if (!device.mission || device.mission.frame !== activeOreFrame()) continue;
    const position = scoutPosition(device);
    if (!position) continue;
    visible.add(id);
    const mesh = drones.get(id) ?? scoutMesh(id);
    if (!mesh) continue;
    const point = orePointToEngine(position);
    point.y = (window.terrainManager?.sampleHeightAtEngine(point.x, point.z)?.y ?? point.y) + 3;
    mesh.position.copyFrom(point);
    mesh.rotation.y += 0.06;
  }
  for (const [id, mesh] of drones)
    if (!visible.has(id)) {
      mesh.dispose();
      drones.delete(id);
    }
}
onMounted(() => {
  timer = setInterval(update, 150);
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
  clear();
});
</script>
