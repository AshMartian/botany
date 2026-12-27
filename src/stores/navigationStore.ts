import { defineStore } from 'pinia';
import { clampPoint, type MapPoint } from '@/models/navigation/AtlasCoordinates';

const KEY = 'terraform-navigation-v1';
function read(): { waypoint: MapPoint | null; planningWaterLevel: number } {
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
    };
  } catch {
    return { waypoint: null, planningWaterLevel: 256 };
  }
}
export const useNavigationStore = defineStore('navigation', {
  state: read,
  actions: {
    persist() {
      try {
        localStorage.setItem(
          KEY,
          JSON.stringify({ waypoint: this.waypoint, planningWaterLevel: this.planningWaterLevel })
        );
      } catch {
        /* Navigation remains available without storage. */
      }
    },
    setWaypoint(point: MapPoint | null) {
      this.waypoint = point ? clampPoint(point) : null;
      this.persist();
    },
    setWaterLevel(level: number) {
      if (!Number.isFinite(level)) return;
      this.planningWaterLevel = Math.max(0, Math.min(512, level));
      this.persist();
    },
  },
});
