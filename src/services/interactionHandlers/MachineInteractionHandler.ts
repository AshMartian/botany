// src/services/interactionHandlers/MachineInteractionHandler.ts
import { PickingInfo } from '@babylonjs/core';
import { InteractionHandler } from '@/services/CrosshairService';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';

function onConnection(hit: PickingInfo | null) {
  const m = hit?.pickedMesh;
  if (!m || m.isDisposed?.()) return;
  const meta = m.metadata;
  if (
    !(
      meta?.siteLineId ||
      meta?.routeSignal ||
      meta?.internalConveyor ||
      meta?.internalLoad ||
      meta?.inlet
    )
  )
    return;
  const glance = useMachineGlanceStore();
  if (
    glance.connection &&
    glance.near &&
    glance.target === (meta.siteLineId || meta.routeSignal || meta.buildingId)
  )
    return glance;
}

function station(hit: PickingInfo | null) {
  const mesh = hit?.pickedMesh;
  if (!mesh || mesh.isDisposed?.()) return;
  return mesh.metadata?.station ?? mesh.metadata;
}

export class MachineInteractionHandler implements InteractionHandler {
  readonly icon: import('@/stores/playerStore').ActionIcon = 'console';
  public priority = 8;

  private get buildingStore() {
    return useBuildingStore();
  }

  private get machineStore() {
    return useMachineStore();
  }

  canInteract(hit: PickingInfo | null): boolean {
    if (!onConnection(hit) && station(hit)?.type !== 'placedBuilding') {
      return false;
    }

    return !this.buildingStore.isPlacing && !this.machineStore.isOpen;
  }

  getInteractionText(hit: PickingInfo | null): [string, string?, number?] {
    const connection = onConnection(hit)?.connection;
    if (connection) return [connection.edit, 'F', this.priority];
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

    const line = onConnection(hit);
    if (line) return line.editConnection();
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
  override readonly icon = 'transfer' as const;
  getInteractionText(hit: PickingInfo | null): [string, string, number] {
    const glance = useMachineGlanceStore();
    if (onConnection(hit))
      return [(!glance.pending && glance.connection?.quick?.label) || '', 'E', this.priority];
    const matches = glance.target === station(hit)?.buildingId;
    return [(matches && glance.action?.label) || '', 'E', this.priority];
  }

  getActions(hit: PickingInfo | null) {
    const [text, key] = this.getInteractionText(hit);
    if (!text) return [];
    // Standby leaves one Enable prompt. Both the quick and power bindings still operate it.
    const glance = useMachineGlanceStore();
    const alias =
      hit?.pickedMesh?.metadata?.station && glance.powerAction === text ? 'POWER' : undefined;
    return [{ text, key, icon: this.icon, alias }];
  }

  onInteract(hit: PickingInfo | null, key?: string) {
    if (key !== 'E' || !this.canInteract(hit)) return;
    const line = onConnection(hit);
    if (line) void line.fixConnection();
    else void useMachineGlanceStore().perform(station(hit)?.buildingId);
  }
}

export class IndicatorPowerHandler extends MachineInteractionHandler {
  override readonly icon = 'power' as const;
  getInteractionText(hit: PickingInfo | null): [string, string, number] {
    const glance = useMachineGlanceStore();
    const available =
      hit?.pickedMesh?.metadata?.station && station(hit)?.buildingId === glance.target;
    const label = available && glance.powerAction;
    return [(label && label !== glance.action?.label && label) || '', 'Power', this.priority];
  }
  onInteract(hit: PickingInfo | null, key?: string) {
    if (key === 'POWER' && this.canInteract(hit) && this.getInteractionText(hit)[0])
      return useMachineStore().toggleMachineEnabled(station(hit).buildingId);
  }
}
