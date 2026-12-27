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

  getInteractionText(_hit: PickingInfo | null): [string, string?, number?] {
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
      canPlace && typeof document !== 'undefined' && document.pointerLockElement ? ' or click' : '';
    const primaryText = `[F] ${buildActionText}${click} / [R] Rotate / [X] Cancel`;

    return [primaryText, 'F', this.priority];
  }

  onInteract(_hit: PickingInfo | null, key?: string): void {
    if (!this.buildingStore.isPlacing || !key) return;

    const upperKey = key.toUpperCase();

    if (upperKey === 'F') {
      this.placementService.confirmPlacementAttempt();
    } else if (upperKey === 'R') {
      this.placementService.rotateGhost();
    } else if (upperKey === 'X') {
      this.placementService.cancelPlacementAttempt();
    }
  }
}
