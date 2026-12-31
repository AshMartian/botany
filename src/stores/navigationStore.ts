import { savedRecord, updateRecord } from '@/services/GameRecords';
import { defineStore } from 'pinia';
import { clampPoint, type MapPoint } from '@/models/navigation/AtlasCoordinates';

const KEY = 'terraform-navigation-v1';
const DEFAULT_LEVEL = 256;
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
        : DEFAULT_LEVEL,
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
      planningWaterLevel: DEFAULT_LEVEL,
      waypointLabel: 'Waypoint',
      waypointQuestId: null,
    };
  }
}
export const useNavigationStore = defineStore('navigation', {
  state: () => ({
    ...read(),
    request: { water: 0, waypoint: 0 },
    pending: { water: false, waypoint: false },
    waypointTarget: null as MapPoint | null,
    errors: { water: '', waypoint: '' },
  }),
  getters: {
    saving: (state) => state.pending.waypoint || state.pending.water,
    storageMessage: (state) => state.errors.waypoint || state.errors.water,
  },
  actions: {
    async persist(change: 'water' | 'waypoint') {
      const point = this.waypoint ? { ...this.waypoint } : null;
      const snapshot = {
        waypoint: point,
        planningWaterLevel: this.planningWaterLevel,
        waypointLabel: this.waypointLabel,
        waypointQuestId: this.waypointQuestId,
      };
      const request = ++this.request[change];
      this.pending[change] = true;
      this.errors[change] = '';
      if (change === 'waypoint') this.waypointTarget = point;
      try {
        await updateRecord<typeof snapshot>(KEY, (previous) => {
          previous ??= {
            waypoint: null,
            planningWaterLevel: DEFAULT_LEVEL,
            waypointLabel: 'Waypoint',
            waypointQuestId: null,
          };
          if (change === 'water')
            return { ...previous, planningWaterLevel: snapshot.planningWaterLevel };
          return {
            ...snapshot,
            planningWaterLevel: previous.planningWaterLevel ?? DEFAULT_LEVEL,
          };
        });
        if (request === this.request[change]) this.errors[change] = '';
        return true;
      } catch {
        if (request === this.request[change]) {
          const saved = read();
          if (change === 'water') this.planningWaterLevel = saved.planningWaterLevel;
          else {
            this.waypoint = saved.waypoint;
            this.waypointLabel = saved.waypointLabel;
            this.waypointQuestId = saved.waypointQuestId;
          }
          this.errors[change] =
            change === 'water'
              ? 'Water level not saved. Try again.'
              : 'Waypoint not saved. Try again.';
        }
        return false;
      } finally {
        if (request === this.request[change]) this.pending[change] = false;
      }
    },
    setWaypoint(point: MapPoint | null, label = 'Waypoint', questId?: string) {
      const next = point ? clampPoint(point) : null;
      const name =
        point && typeof label === 'string' ? label.trim().slice(0, 100) || 'Waypoint' : 'Waypoint';
      const quest = point && questId ? questId.slice(0, 240) : null;
      if (
        next?.x === this.waypoint?.x &&
        next?.z === this.waypoint?.z &&
        name === this.waypointLabel &&
        quest === this.waypointQuestId
      )
        return;
      this.waypoint = next;
      this.waypointLabel = name;
      this.waypointQuestId = quest;
      return this.persist('waypoint');
    },
    setWaterLevel(level: number) {
      if (!Number.isFinite(level)) return;
      const next = Math.max(0, Math.min(512, level));
      if (next === this.planningWaterLevel) return;
      this.planningWaterLevel = next;
      return this.persist('water');
    },
  },
});
