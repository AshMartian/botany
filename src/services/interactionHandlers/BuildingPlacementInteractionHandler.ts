// src/services/interactionHandlers/BuildingPlacementInteractionHandler.ts
import { useBlockedBuildAction } from '@/services/PlacementFeedback';
import { PickingInfo } from '@babylonjs/core';
import { InteractionHandler } from '@/services/CrosshairService';
import { useBuildingStore } from '@/stores/buildingStore';
import BuildingPlacementService from '@/services/BuildingPlacementService';

export class BuildingPlacementInteractionHandler implements InteractionHandler {
  private buildingStore = useBuildingStore();
  private placementService: BuildingPlacementService;
  public priority = 10;
  private blocker = useBlockedBuildAction();

  constructor(placementService: BuildingPlacementService) {
    this.placementService = placementService;
  }

  canInteract(): boolean {
    return this.buildingStore.isPlacing;
  }

  getActions(): import('@/stores/playerStore').WorldAction[] {
    const canPlace = this.buildingStore.canPlace;
    const { regolithNeeded, regolithYield } = this.buildingStore.earthworksPreview;
    const mouse =
      typeof document !== 'undefined' &&
      !!(
        document.pointerLockElement ||
        document.getElementById('canvas')?.dataset.lookMode === 'drag'
      );
    const detail =
      regolithNeeded > 0
        ? 'Use ' + regolithNeeded + ' Regolith for fill'
        : regolithYield > 0
          ? 'Recover ' + regolithYield + ' Regolith'
          : mouse
            ? 'Left click'
            : undefined;
    const build = canPlace
      ? {
          // Keep the quote in the action identity so a changed price invalidates an old tap.
          text: 'Build' + (detail ? ' · ' + detail : ''),
          displayText: 'Build',
          detail,
        }
      : (this.blocker.value ?? {
          text: this.placementService.routeConflict || 'Move to clear ground',
        });
    return [
      { key: 'F', icon: 'build', ...build, disabled: !canPlace },
      {
        key: 'E',
        alias: 'R',
        icon: 'rotate',
        text: 'Rotate',
        detail: mouse ? 'Middle click' : undefined,
      },
      {
        key: 'Q',
        alias: 'X',
        icon: 'cancel',
        text: 'Cancel',
        detail: mouse ? 'Right click' : undefined,
      },
    ];
  }

  onInteract(_hit: PickingInfo | null, key?: string): void {
    if (!this.buildingStore.isPlacing || this.buildingStore.isPlacementPending || !key) return;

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
