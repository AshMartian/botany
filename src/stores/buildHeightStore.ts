import { defineStore } from 'pinia';
import {
  MAX_GRADE_OFFSET,
  boundedHeight,
  roundedHeight,
  snapLevel,
  type LevelReference,
} from '@/models/building/BuildHeight';

// A construction-session draft. It never writes terrain, inventory or saved
// structures; the existing paid placement command owns all durable changes.
export const useBuildHeightStore = defineStore('build-height', {
  state: () => ({
    mode: 'ground' as 'ground' | 'level',
    level: 0,
    reference: '',
    ground: 0,
    target: 0,
    floor: 0,
    enabled: false,
    fixed: false,
    quoting: false,
    references: [] as LevelReference[],
  }),
  actions: {
    reset() {
      this.mode = 'ground';
      this.reference = '';
      this.enabled = false;
      this.quoting = false;
    },
    resolve(ground: number, floor: number, fixed = false) {
      this.ground = ground;
      this.floor = floor;
      this.fixed = fixed;
      this.target = fixed || this.mode === 'ground' ? ground : roundedHeight(this.level - floor);
      return this.target;
    },
    groundLevel() {
      this.mode = 'ground';
      this.reference = '';
      this.quoting = true;
    },
    setBase(value: number, snap = true) {
      if (!Number.isFinite(value) || this.fixed || !this.enabled) return;
      const bounded = boundedHeight(value, this.ground);
      const match = snap
        ? snapLevel(
            bounded,
            this.references.filter(
              (r) => Math.abs(r.point.y + r.floor - this.floor - this.ground) <= MAX_GRADE_OFFSET
            ),
            this.floor
          )
        : undefined;
      const target = match ? match.point.y + match.floor - this.floor : bounded;
      this.quoting = true;
      this.mode = 'level';
      this.level = roundedHeight(target + this.floor);
      this.reference = match?.id ?? '';
      this.target = target;
    },
    match(id: string) {
      if (id === 'ground') {
        this.groundLevel();
        return;
      }
      const level = this.references.find((r) => r.id === id);
      if (
        !level ||
        this.fixed ||
        !this.enabled ||
        Math.abs(level.point.y + level.floor - this.floor - this.ground) > MAX_GRADE_OFFSET
      )
        return;
      this.quoting = true;
      this.mode = 'level';
      this.level = roundedHeight(level.point.y + level.floor);
      this.reference = id;
    },
  },
});
