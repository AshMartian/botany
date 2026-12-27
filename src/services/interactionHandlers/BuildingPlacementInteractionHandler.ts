// src/services/interactionHandlers/BuildingPlacementInteractionHandler.ts
import { PickingInfo } from '@babylonjs/core';
import { InteractionHandler } from '@/services/CrosshairService';
import { useBuildingStore } from '@/stores/buildingStore';
import BuildingPlacementService from '@/services/BuildingPlacementService';

export class BuildingPlacementInteractionHandler implements InteractionHandler {
  private buildingStore = useBuildingStore();
  private placementService: BuildingPlacementService;
  public priority = 10;

  constructor(placementService: BuildingPlacementService) {
    this.placementService = placementService;
  }

  canInteract(_hit: PickingInfo | null): boolean {
    return this.buildingStore.isPlacing;
  }

  getActions(): import('@/stores/playerStore').WorldAction[] {
    const canPlace = this.buildingStore.canPlace;
    const { regolithNeeded, regolithYield } = this.buildingStore.earthworksPreview;
    let buildActionText = canPlace ? 'Build' : '(Cannot Place)';

    if (canPlace && regolithNeeded > 0) {
      buildActionText = `Build (Fill: ${regolithNeeded} Regolith)`;
    } else if (canPlace && regolithYield > 0) {
      buildActionText = `Build (+${regolithYield} Regolith)`;
    } else if (!canPlace && regolithNeeded > 0) {
      buildActionText = `(Need ${regolithNeeded} Regolith to Fill)`;
    }

    if (!canPlace && this.placementService.routeConflict)
      buildActionText = this.placementService.routeConflict;
    const click =
      canPlace &&
      typeof document !== 'undefined' &&
      (document.pointerLockElement ||
        document.getElementById('canvas')?.dataset.lookMode === 'drag')
        ? ' or click'
        : '';
    return [
      { key: 'F', icon: 'build', text: buildActionText + click, disabled: !canPlace },
      { key: 'E', alias: 'R', icon: 'rotate', text: 'Rotate' },
      { key: 'Q', alias: 'X', icon: 'cancel', text: 'Cancel' },
    ];
  }

  onInteract(_hit: PickingInfo | null, key?: string): void {
    if (!this.buildingStore.isPlacing || !key) return;

    const upperKey = key.toUpperCase();

    if (upperKey === 'F') {
      this.placementService.confirmPlacementAttempt();
    } else if (upperKey === 'E' || upperKey === 'R') {
      this.placementService.rotateGhost();
    } else if (upperKey === 'Q' || upperKey === 'X') {
      this.placementService.cancelPlacementAttempt();
    }
  }
}
