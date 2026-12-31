import { Color3, type Scene, type AbstractMesh } from '@babylonjs/core';
import { computed } from 'vue';
import { signalLamp } from '@/models/common/character/Workshop';
import { districtLights } from '@/models/scene/ColonyLights';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';

export function startColonyLighting(scene: Scene) {
  const { signal, frame } = districtLights(scene);
  const machines = useMachineStore(),
    player = usePlayerStore(),
    colony = useColonyStore(),
    inspector = useBuildingInspectorStore();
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
    frame(scene.activeCamera.globalPosition, machines.powerDispatch.growLights, inspector.activeId);
  });
}
