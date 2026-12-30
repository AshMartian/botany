// src/services/interactionHandlers/BuildingPlacementInteractionHandler.ts
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { turnStep } from '@/services/PlacementRotation';
import { placementBill, useBlockedBuildAction } from '@/services/PlacementFeedback';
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
    if (this.buildingStore.isPlacementPending)
      return [{ key: 'F', icon: 'build', text: 'Placing structure…', disabled: true }];
    const canPlace = this.buildingStore.canPlace;
    const { regolithNeeded, regolithYield } = this.buildingStore.earthworksPreview;
    const mouse =
      typeof document !== 'undefined' &&
      !!(
        document.pointerLockElement ||
        document.getElementById('canvas')?.dataset.lookMode === 'drag'
      );
    const bill = placementBill();
    const pipeCost = Object.entries(bill.cost)
      .map(([item, amount]) => amount + ' ' + item)
      .join(', ');
    const detail = bill.pipes
      ? (this.buildingStore.placingFromInventoryStackId
          ? '1 kit' + (pipeCost ? ' + ' + pipeCost : '')
          : pipeCost || 'No extra materials') +
        ' · Connect ' +
        bill.pipes +
        (bill.pipes === 1 ? ' pipe' : ' pipes')
      : regolithNeeded > 0
        ? 'Use ' + regolithNeeded + ' Regolith for fill'
        : regolithYield > 0
          ? 'Recover ' + regolithYield + ' Regolith'
          : mouse
            ? 'Left click'
            : undefined;
    const id = this.buildingStore.selectedBlueprintId;
    const name = canPlace && id && BuildRegistry.getById(id)?.name;
    const label = name ? 'Build ' + name : 'Build';
    const build = canPlace
      ? {
          // Keep the quote in the action identity so a changed price invalidates an old tap.
          text: label + (detail ? ' · ' + detail : ''),
          displayText: label,
          detail,
        }
      : (this.blocker.value ?? {
          text: this.placementService.routeConflict || 'Move to clear ground',
        });
    return [
      { key: 'F', icon: 'build', ...build, disabled: !canPlace },
      { key: 'Z', icon: 'rotate', text: 'Rotate left' },
      {
        key: 'E',
        alias: 'R',
        icon: 'rotate',
        text: 'Rotate right',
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
    } else if (upperKey === 'Z' || upperKey === 'E' || upperKey === 'R') {
      this.placementService.rotateGhost(upperKey === 'Z' ? -turnStep : turnStep);
    } else if (upperKey === 'Q' || upperKey === 'X') {
      this.placementService.cancelPlacementAttempt();
    }
  }
}
