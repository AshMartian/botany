import { savedRecord, updateRecord } from '@/services/GameRecords';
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
    const data = savedRecord(KEY) ?? {};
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
  state: () => ({ ...read(), request: 0, saving: false, storageMessage: '' }),
  actions: {
    async persist(change: 'water' | 'waypoint') {
      const point = this.waypoint ? { ...this.waypoint } : null;
      const snapshot = {
        waypoint: point,
        planningWaterLevel: this.planningWaterLevel,
        waypointLabel: this.waypointLabel,
        waypointQuestId: this.waypointQuestId,
      };
      const request = ++this.request;
      this.saving = true;
      try {
        await updateRecord<typeof snapshot>(KEY, (previous) => {
          if (!previous) return snapshot;
          if (change === 'water')
            return { ...previous, planningWaterLevel: snapshot.planningWaterLevel };
          return {
            ...snapshot,
            planningWaterLevel: previous.planningWaterLevel ?? snapshot.planningWaterLevel,
          };
        });
        if (request === this.request) this.storageMessage = '';
        return true;
      } catch {
        if (request === this.request) {
          Object.assign(this, read());
          this.storageMessage = 'Could not save map changes. Try again.';
        }
        return false;
      } finally {
        if (request === this.request) this.saving = false;
      }
    },
    setWaypoint(point: MapPoint | null, label = 'Waypoint', questId?: string) {
      this.waypoint = point ? clampPoint(point) : null;
      this.waypointLabel =
        point && typeof label === 'string' ? label.trim().slice(0, 100) || 'Waypoint' : 'Waypoint';
      this.waypointQuestId = point && typeof questId === 'string' ? questId.slice(0, 240) : null;
      return this.persist('waypoint');
    },
    setWaterLevel(level: number) {
      if (!Number.isFinite(level)) return;
      this.planningWaterLevel = Math.max(0, Math.min(512, level));
      return this.persist('water');
    },
  },
});
