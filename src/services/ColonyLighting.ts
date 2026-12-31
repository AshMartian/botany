import { Color3, type Scene, type AbstractMesh, type TransformNode } from '@babylonjs/core';
import { computed, watch } from 'vue';
import { getActivePinia } from 'pinia';
import { type PlacedBuildingData, useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useFloodlightStore } from '@/stores/floodlightStore';
import { floodlightTarget } from '@/models/machines/GrowLights';
import { previewEnergy } from '@/models/machines/FactoryEnergy';
import { climateActive, climateAt } from '@/models/MarsClimate';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { setGrowLights } from '@/models/building/GrowLamps';
import { signalLamp } from '@/models/common/character/Workshop';
import { districtLights, type mountFixture } from '@/models/scene/ColonyLights';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';

export function startColonyLighting(scene: Scene) {
  const { signal, frame } = districtLights(scene);
  const machines = useMachineStore(),
    player = usePlayerStore(),
    colony = useColonyStore(),
    inspector = useBuildingInspectorStore(),
    editor = useFloodlightStore();
  const color = computed(() => {
    const lamp = signalLamp(colony.preview ?? colony.data);
    return { tint: Color3.FromHexString(lamp.hex).toLinearSpace(), strength: lamp.strength };
  });
  let foot: AbstractMesh | null = null;
  const sun = scene.getLightById('MainDirectionLight');
  scene.onBeforeRenderObservable.add(() => {
    if (!scene.activeCamera) return;
    if (!foot || foot.isDisposed() || foot.id !== 'playerFoot_' + player.selfPlayerId)
      foot = scene.getMeshById('playerFoot_' + player.selfPlayerId);
    if (foot?.isEnabled()) {
      const { tint, strength } = color.value;
      signal.position.copyFrom(foot.absolutePosition).addInPlaceFromFloats(0, 0.24, 0);
      signal.diffuse.copyFrom(tint);
      tint.scaleToRef(0.15, signal.specular);
      signal.intensity = strength * (0.08 + 0.68 * Math.max(0, 1 - (sun?.intensity ?? 0)));
    } else signal.intensity = 0;
    frame(
      scene.activeCamera.globalPosition,
      machines.powerDispatch.growLights,
      editor.previewId || inspector.activeId
    );
  });
}

export function followFloodlight(
  root: TransformNode,
  site: PlacedBuildingData,
  mount: NonNullable<ReturnType<typeof mountFixture>>
) {
  if (!getActivePinia()) return; // Offline display scenes use the authored pose.
  const buildings = useBuildingStore(),
    machines = useMachineStore(),
    editor = useFloodlightStore();
  const current = computed(() => buildings.sitesById?.get(site.id) ?? site);
  const point = watch(
    () => editor.settings(current.value),
    (settings) => mount.point(settings),
    { immediate: true, deep: true }
  );
  root.onDisposeObservable.addOnce(point);

  // Re-quote a changed load without mutating production or debiting batteries.
  // Panning a beam or changing its tint alone never re-dispatches the grid.
  const target = computed(() => {
    if (editor.previewId !== site.id || !editor.draft) return;
    if (machines.scheduledOff.has(site.id)) return 0;
    const s = current.value;
    const pos = s.globalPosition ?? worldPosition(s, WorldManager.getSpatialOrigin());
    return floodlightTarget(editor.draft, climateActive() ? climateAt(pos, false) : undefined);
  });
  const preview = computed(() => {
    const request = target.value;
    if (request === undefined || request === machines.growLightTargets.get(site.id)) return;
    const levels = new Map(machines.growLightTargets);
    levels.set(site.id, request);
    const changed = buildings.placedBuildings.map((s) =>
      s.id === site.id ? { ...s, floodlight: editor.settings(s) } : s
    );
    return (
      previewEnergy(
        useProductionStore().data,
        changed,
        machines.disabledBuildingIds,
        machines.renewableFactors,
        levels
      ).growLights.get(site.id)?.level ?? 0
    );
  });
  const power = watch(
    [preview, () => machines.powerDispatch.growLights.get(site.id)?.level],
    ([draft, delivered]) => {
      mount.preview(draft);
      setGrowLights(root, draft ?? delivered ?? 0);
    },
    { immediate: true }
  );
  root.onDisposeObservable.addOnce(power);
}
