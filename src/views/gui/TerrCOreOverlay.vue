<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue';
import WorldManager from '@/models/terrain/WorldManager';
import { Color3, MeshBuilder, Vector3, type LinesMesh } from '@babylonjs/core';
import { useMachineStore } from '@/stores/machineStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useTerrCControlStore } from '@/stores/terrCControlStore';
import { oreToEngine } from '@/models/terrain/OreCoordinates';
import { knownOreRows } from '@/models/machines/OreSurveyPresentation';
import { drillOrigin } from '@/models/machines/OreTargets';
import { drillPose, oreApproachIssue } from '@/models/machines/OreDrill';
import { terrCWorkSite } from '@/models/machines/TerrCLocal';
import { sceneGroundNavigation } from '@/services/RoverService';
import { mineManualTrail } from '@/services/MineNavigation';
import { mineLiftSurvey } from '@/services/MineNavigation';
import { mineFeederPath } from '@/models/terrain/MinePath';
import { quarryAtWorkface } from '@/services/QuarryView';
import { engineToOre, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { useMineStore } from '@/stores/mineStore';
const props = defineProps<{ siteId?: string }>();
const machines = useMachineStore(),
  buildings = useBuildingStore(),
  production = useProductionStore(),
  controls = useTerrCControlStore();
let timer: ReturnType<typeof setInterval>;
let lines: LinesMesh[] = [];
function clear() {
  lines.forEach((l) => l.dispose());
  lines = [];
}
function line(name: string, points: Vector3[], color: string) {
  const mesh = MeshBuilder.CreateLines(name, { points }, window.scene);
  mesh.color = Color3.FromHexString(color);
  mesh.isPickable = false;
  mesh.renderingGroupId = 1;
  mesh.metadata = { terrCOreOverlay: true };
  lines.push(mesh);
}
function refresh() {
  clear();
  const id =
    props.siteId || controls.activeId || (machines.isOpen ? machines.activeBuildingId : '');
  const home = buildings.placedBuildings.find(
    (s) => s.id === id && s.blueprintId === 'excavator_01'
  );
  if (!home || !window.scene || window.scene.isDisposed) return;
  const unit = production.data.units[home.id],
    nav = sceneGroundNavigation(window.scene, true),
    site = terrCWorkSite(home, unit, nav.engineOrigin);
  if (useMineStore().previewId === home.id && unit?.mine && unit.quarryPlan?.mine && !unit.mine.lift) {
    const survey = mineLiftSurvey(unit.quarryPlan);
    if (!survey.issue) {
      const active = quarryAtWorkface(unit.quarryPlan, engineToOre({ x: 0, y: 0, z: 0 }));
      const path = mineFeederPath(active, { ...survey, built: 0, assembly: 0, parcels: [] }).map(
        (p) => {
          const q = orePointToEngine(p);
          return new Vector3(q.x, q.y + 0.12, q.z);
        }
      );
      for (const offset of [-0.38, 0.38])
        line(
          'Planned mine feeder',
          path.map((p) => p.add(new Vector3(offset, 0, 0))),
          '#80e8f2'
        );
    }
  }
  const origin = drillOrigin(site);
  const surface = (x: number, z: number) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
  for (const row of knownOreRows(production.data.ore, origin, oreToEngine)
    .filter((r) => r.remaining > 0 && (r.distance ?? Infinity) <= 48)
    .slice(0, 8)) {
    const center = oreToEngine(row.deposit);
    if (!center) continue;
    const points: Vector3[] = [];
    for (let i = 0; i <= 32; i++) {
      const a = (i * Math.PI) / 16,
        x = center.x + Math.cos(a) * row.deposit.radius,
        z = center.z + Math.sin(a) * row.deposit.radius,
        y = surface(x, z);
      if (y === undefined) break;
      points.push(new Vector3(x, y + 0.12, z));
    }
    if (points.length === 33)
      line(
        'Terr-C surveyed ore footprint',
        points,
        row.deposit.id === unit?.oreDepositId ? '#8dfff0' : row.assignable ? '#f4c168' : '#a8a9a8'
      );
  }
  if (unit?.terrC) {
    const waypoints =
      unit.terrC.route && unit.quarryPlan
        ? mineManualTrail(unit.quarryPlan, unit.terrC.route.work)
        : unit.terrC.trail;
    const route = waypoints.map((p) => {
      const e = WorldManager.toEngine(new Vector3(p.x, p.y, p.z));
      return new Vector3(e.x, e.y + 0.16, e.z);
    });
    line('Terr-C home route', route, /blocked/.test(unit.status ?? '') ? '#ff927e' : '#92cfff');
  }
  const homePoint = drillOrigin(home);
  const ring = Array.from({ length: 33 }, (_, i) => {
    const a = (i * Math.PI) / 16;
    return new Vector3(
      homePoint.x + Math.cos(a) * 2.2,
      homePoint.y + 0.15,
      homePoint.z + Math.sin(a) * 2.2
    );
  });
  line('Terr-C home unloading point', ring, '#92cfff');
  const ore = unit?.oreDepositId && production.data.ore?.deposits[unit.oreDepositId];
  if (unit && ore) {
    const pose = drillPose(site, ore, unit);
    if (pose) {
      const issue = oreApproachIssue(
        site,
        production.data,
        unit,
        nav,
        new Map(buildings.placedBuildings.map((s) => [s.id, s]))
      );
      line(
        'Terr-C shaft approach',
        [
          new Vector3(origin.x, origin.y + 0.2, origin.z),
          new Vector3(pose.at(1).x, pose.at(1).y + 0.2, pose.at(1).z),
          new Vector3(
            pose.mouth.x,
            (surface(pose.mouth.x, pose.mouth.z) ?? pose.mouth.y) + 0.2,
            pose.mouth.z
          ),
        ],
        issue ? '#ff927e' : '#8dfff0'
      );
    }
  }
}
onMounted(() => {
  refresh();
  timer = setInterval(refresh, 500);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  clear();
});
</script>
<template><span hidden aria-hidden="true"></span></template>
