import type { PickingInfo } from '@babylonjs/core';
import type { InteractionHandler } from '@/services/CrosshairService';
import { getPersonalStarship, type PersonalStarship } from '@/services/PersonalStarship';
import { PIONEER_TARGET_ID } from '@/services/PioneerTarget';
import { useStarshipStore } from '@/stores/starshipStore';
import { useBuildingStore } from '@/stores/buildingStore';
import type { WorldAction } from '@/stores/playerStore';
import { isPropellantFull } from '@/models/starship/ShipState';

export class PioneerInteractionHandler implements InteractionHandler {
  readonly priority = 10;
  private refuelling: PersonalStarship | undefined;

  private service(hit: PickingInfo | null) {
    const mesh = hit?.pickedMesh;
    if (!mesh?.metadata?.personalStarship || mesh.isDisposed() || !mesh.isEnabled()) return;
    const service = getPersonalStarship(mesh.getScene());
    return service?.current() ? service : undefined;
  }

  canInteract(hit: PickingInfo | null): boolean {
    const ship = useStarshipStore();
    return (
      !!this.service(hit) &&
      !useBuildingStore().isPlacing &&
      !ship.piloting &&
      !ship.replacementPending &&
      !ship.pendingCrash
    );
  }

  getActions(hit: PickingInfo | null): readonly WorldAction[] {
    const service = this.service(hit);
    if (!service) return [];
    const ship = useStarshipStore();
    if (ship.landingCheckpointPending)
      return [
        {
          targetId: PIONEER_TARGET_ID,
          key: 'E',
          repeat: false,
          icon: 'load',
          text: 'Retry landing save',
          disabled: ship.busy,
        },
      ];
    const pending = this.refuelling === service;
    const full = isPropellantFull(ship.fuel);
    const boardable = service.canBoard();
    const gain = Math.min(10, Math.round((1 - ship.fuel) * 1000) / 10);
    return [
      {
        targetId: PIONEER_TARGET_ID,
        key: 'F',
        repeat: false,
        icon: 'board',
        text: 'Board shuttle',
        disabled: pending || !boardable,
        detail: pending ? 'Wait for refuelling' : !boardable ? 'Approach front stairs' : undefined,
      },
      {
        targetId: PIONEER_TARGET_ID,
        key: 'E',
        repeat: false,
        icon: 'load',
        text: pending
          ? 'Refuelling…'
          : full
            ? 'Propellant full'
            : gain > 0
              ? `Refuel +${gain}%`
              : 'Refuel <0.1%',
        detail: full ? undefined : '1 Methane · 4 Oxygen',
        disabled: pending || ship.busy || !ship.landed || !ship.nearby || full,
        cooldown: pending ? { readyAt: 0, durationMs: 0, pending: true } : undefined,
      },
    ];
  }

  async onInteract(hit: PickingInfo | null, key?: string): Promise<void> {
    if (!this.canInteract(hit)) return;
    const service = this.service(hit);
    const action = this.getActions(hit).find((candidate) => candidate.key === key?.toUpperCase());
    if (!service || !action || action.disabled) return;
    if (useStarshipStore().landingCheckpointPending) {
      await service.summon();
      return;
    }
    if (action.key === 'F') {
      await service.board();
      return;
    }
    this.refuelling = service;
    try {
      await service.refuel();
    } catch {
      if (service.current()) useStarshipStore().error = 'Refuelling could not finish. Try again.';
    } finally {
      if (this.refuelling === service) this.refuelling = undefined;
    }
  }
}
