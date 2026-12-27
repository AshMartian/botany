// src/services/interactionHandlers/MachineInteractionHandler.ts
import { PickingInfo } from '@babylonjs/core';
import { InteractionHandler } from '@/services/CrosshairService';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';

import { useMachineControlsStore } from '@/stores/machineControlsStore';

function station(hit: PickingInfo | null) {
  const mesh = hit?.pickedMesh;
  if (!mesh || mesh.isDisposed?.()) return;
  return mesh.metadata?.station ?? mesh.metadata;
}

export class MachineInteractionHandler implements InteractionHandler {
  public priority = 8;

  private get buildingStore() {
    return useBuildingStore();
  }

  private get machineStore() {
    return useMachineStore();
  }

  canInteract(hit: PickingInfo | null): boolean {
    if (station(hit)?.type !== 'placedBuilding') {
      return false;
    }

    return !this.buildingStore.isPlacing && !this.machineStore.isOpen;
  }

  getInteractionText(hit: PickingInfo | null): [string, string?, number?] {
    const blueprintId = station(hit)?.blueprintId as string | undefined;
    const def = blueprintId ? MachineRegistry.get(blueprintId) : undefined;
    return [`Open ${def?.title || 'Structure'}`, 'F', this.priority];
  }

  onInteract(hit: PickingInfo | null, key?: string): void {
    if (key && key.toUpperCase() !== 'F') {
      return;
    }

    if (!this.canInteract(hit)) {
      return;
    }

    const metadata = station(hit);
    const buildingId = metadata?.buildingId as string | undefined;
    const blueprintId = metadata?.blueprintId as string | undefined;

    if (!buildingId || !blueprintId) {
      return;
    }

    this.machineStore.openMachine(buildingId, blueprintId);

    if (typeof document !== 'undefined' && typeof document.exitPointerLock === 'function') {
      document.exitPointerLock();
    }
  }
}

/** A second prompt uses the same hit, key revalidation and cooldown as the console. */
export class MachineQuickActionHandler extends MachineInteractionHandler {
  getInteractionText(hit: PickingInfo | null): [string, string, number] {
    const glance = useMachineGlanceStore();
    const matches = glance.target === station(hit)?.buildingId;
    return [(matches && glance.action?.label) || '', 'E', this.priority];
  }

  onInteract(hit: PickingInfo | null, key?: string) {
    if (key === 'E' && this.canInteract(hit))
      void useMachineGlanceStore().perform(station(hit)?.buildingId);
  }
}

export class IndicatorPowerHandler extends MachineInteractionHandler {
  getInteractionText(hit: PickingInfo | null): [string, string, number] {
    const glance = useMachineGlanceStore(),
      controls = useMachineControlsStore();
    const bound = controls.bindings.key.Power || controls.bindings.pad.Power;
    const available =
      bound && hit?.pickedMesh?.metadata?.station && station(hit)?.buildingId === glance.target;
    return [(available && glance.powerAction) || '', 'Power', this.priority];
  }
  onInteract(hit: PickingInfo | null, key?: string) {
    if (key === 'POWER' && this.canInteract(hit) && this.getInteractionText(hit)[0])
      useMachineStore().toggleMachineEnabled(station(hit).buildingId);
  }
}
