import { computed, watch } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { activeOreFrame, engineToOre } from '@/models/terrain/OreCoordinates';
import { excavationZones } from '@/models/building/ExcavationFootprint';
import { previewBoundary } from '@/models/building/StructureBoundaries';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMaterialStore } from '@/stores/materialStore';
import { usePlayerStore } from '@/stores/playerStore';
import { placementReach } from './BuildingPlacementService';
import { EXCAVATION_EARTHWORKS_MESSAGE, EXCAVATION_SUPPORT_MESSAGE } from './PlacementMessages';
import { overlappingPipes, pipeJunctionQuote } from '@/models/building/UtilityJunction';

// Only these two validation results describe the position under the cursor.
// Other messages in placementError can be receipts or failed save/refund attempts.
const leveling = { text: 'Excavation nearby', detail: 'Move until Build is available.' };
const siteIssues = new Map([
  [EXCAVATION_EARTHWORKS_MESSAGE, leveling],
  [
    EXCAVATION_SUPPORT_MESSAGE,
    { text: 'Unstable ground', detail: 'Move the supports clear of the excavation.' },
  ],
]);

export function siteIssue(message: string | null) {
  return message ? siteIssues.get(message) : undefined;
}

// A cut can span several sectors and block both sides. Check behind the suit
// too, reporting only excavation clearance. Placement still validates the new aim.
function levelingHint() {
  const aim = useColonyStore().aim;
  const foot = globalThis.scene?.getMeshByName(
    'playerFoot_' + usePlayerStore().selfPlayerId
  )?.position;
  const b = useBuildingStore();
  const bp = b.availableBlueprints.find((bp) => bp.id === b.selectedBlueprintId);
  const excavation = useProductionStore().data.excavation;
  if (!aim || !foot || !bp || !excavation || b.worldBuild) return leveling;
  const dx = aim.x - foot.x,
    dz = aim.z - foot.z;
  const design = b.configuredBlueprint(bp);
  const frame = activeOreFrame();
  for (let degrees = 30; degrees <= 180; degrees += 30) {
    const angle = (degrees * Math.PI) / 180;
    for (const side of [-1, 1]) {
      const c = Math.cos(angle),
        s = Math.sin(angle) * side;
      const aimPoint = {
        x: foot.x + dx * c + dz * s,
        z: foot.z + dz * c - dx * s,
        y: foot.y,
      };
      if (
        !excavationZones(
          previewBoundary(design, aimPoint, 0),
          useProductionStore().data,
          engineToOre(aimPoint),
          frame
        ).length
      ) {
        return {
          text: leveling.text,
          detail:
            degrees === 180
              ? 'Aim behind you.'
              : `Aim ${degrees}° to the ${side < 0 ? 'left' : 'right'}.`,
        };
      }
    }
  }
  return { ...leveling, detail: 'Walk farther from the dig site.' };
}

function aimIssue() {
  const buildings = useBuildingStore();
  const aim = useColonyStore().aim;
  if (!aim) return 'Aim at the ground';
  const foot = globalThis.scene?.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
  const source = buildings.availableBlueprints.find((b) => b.id === buildings.selectedBlueprintId);
  if (!foot || !source) return;
  const bp = buildings.configuredBlueprint(source);
  const distance = Math.hypot(aim.x - foot.position.x, aim.z - foot.position.z);
  const clearance =
    bp.foundationFootprint?.shape === 'polygon' ? 2 : Math.max(2, (bp.footprintRadius ?? 0) + 0.3);
  if (distance < clearance) return 'Aim farther from your suit';
  if (distance > placementReach(bp) + 0.001) return 'Aim closer';
}

// The reticle stays mounted while changing cameras. Retire a site warning as
// soon as the ray no longer describes a valid target, even in the drone view.
export function watchPlacementTarget() {
  const buildings = useBuildingStore();
  watch(
    () => {
      if (!siteIssue(buildings.placementError)) return false;
      return (
        !buildings.isPlacing ||
        !buildings.selectedBlueprintId ||
        buildings.canPlace ||
        !!aimIssue() ||
        (!!buildings.worldBuild && !buildings.worldAim)
      );
    },
    (obsolete) => {
      if (obsolete) buildings.placementError = null;
    },
    { immediate: true }
  );
}

// Validation refreshes its reason each render. Only resample the arc when
// the actual aim, blueprint or surrounding excavation data changes.
export function useBlockedBuildAction() {
  const hint = computed(levelingHint);
  return computed(() => blockedBuildAction(() => hint.value));
}

export function placementBill() {
  const b = useBuildingStore();
  const source = b.availableBlueprints.find((bp) => bp.id === b.selectedBlueprintId);
  const cost: Record<string, number> =
    source && !b.placingFromInventoryStackId
      ? { ...b.configuredBlueprint(source).resourceCost }
      : {};
  const fill = b.earthworksPreview.regolithNeeded;
  if (fill) cost.Regolith = (cost.Regolith ?? 0) + fill;
  const aim = useColonyStore().aim;
  const lines = useProductionStore().data.lines ?? [];
  const cuts =
    source?.id === 'pipe_joint_01' && aim ? overlappingPipes(aim, b.placedBuildings, lines) : [];
  if (aim && cuts.length) {
    const quote = pipeJunctionQuote(
      { id: 'preview-fitting', blueprintId: 'pipe_joint_01', position: { ...aim, y: 0 } },
      b.placedBuildings,
      lines,
      cuts
    );
    for (const [name, amount] of Object.entries(quote.cost))
      cost[name] = (cost[name] ?? 0) + amount;
  }
  return { cost, fill, pipes: cuts.length };
}
function blockedBuildAction(hint: () => typeof leveling) {
  const b = useBuildingStore();
  const aim = aimIssue();
  if (aim) return { text: aim };
  const site = siteIssue(b.placementError);
  if (site) return site === leveling ? hint() : site;
  if (!b.canPlan) return;

  // Only a settled, clear site can be blocked solely by its material bill.
  const { cost, fill } = placementBill();
  const materials = useMaterialStore();
  for (const [name, amount] of Object.entries(cost)) {
    const missing = amount - materials.count(name);
    if (missing > 0) {
      return {
        text: 'Need ' + missing + ' more ' + name,
        detail: name === 'Regolith' && fill ? 'Leveling costs ' + fill + ' Regolith.' : undefined,
      };
    }
  }
  return {
    text: b.placingFromInventoryStackId ? 'Check your building kit' : 'Check building supplies',
  };
}
