import { defineStore } from 'pinia';
import { clampPoint, type MapPoint } from '@/models/navigation/AtlasCoordinates';

const KEY = 'terraform-navigation-v1';
function read(): {
  waypoint: MapPoint | null;
  planningWaterLevel: number;
  waypointLabel: string;
  waypointQuestId: string | null;
} {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return {
      waypoint:
        Number.isFinite(data.waypoint?.x) && Number.isFinite(data.waypoint?.z)
          ? clampPoint(data.waypoint)
          : null,
      planningWaterLevel: Number.isFinite(data.planningWaterLevel)
        ? Math.max(0, Math.min(512, data.planningWaterLevel))
        : 256,
      waypointLabel:
        typeof data.waypointLabel === 'string'
          ? data.waypointLabel.trim().slice(0, 100)
          : 'Waypoint',
      waypointQuestId:
        typeof data.waypointQuestId === 'string' ? data.waypointQuestId.slice(0, 240) : null,
    };
  } catch {
    return {
      waypoint: null,
      planningWaterLevel: 256,
      waypointLabel: 'Waypoint',
      waypointQuestId: null,
    };
  }
}
export const useNavigationStore = defineStore('navigation', {
  state: read,
  actions: {
    persist() {
      try {
        localStorage.setItem(
          KEY,
          JSON.stringify({
            waypoint: this.waypoint,
            planningWaterLevel: this.planningWaterLevel,
            waypointLabel: this.waypointLabel,
            waypointQuestId: this.waypointQuestId,
          })
        );
      } catch {
        /* Navigation remains available without storage. */
      }
    },
    setWaypoint(point: MapPoint | null, label = 'Waypoint', questId?: string) {
      this.waypoint = point ? clampPoint(point) : null;
      this.waypointLabel =
        point && typeof label === 'string' ? label.trim().slice(0, 100) || 'Waypoint' : 'Waypoint';
      this.waypointQuestId = point && typeof questId === 'string' ? questId.slice(0, 240) : null;
      this.persist();
    },
    setWaterLevel(level: number) {
      if (!Number.isFinite(level)) return;
      this.planningWaterLevel = Math.max(0, Math.min(512, level));
      this.persist();
    },
  },
});
