import { computed, shallowRef } from 'vue';
import type { Point2 } from '@/models/machines/Spatial';

type Pose = {
  aim: Point2;
  yaw: number;
  height?: { mode: 'ground' | 'level'; level: number; reference: string };
};

// A preview owns its own history. A camera drag, an interrupted turn and a
// transaction that never started must never pop a committed world command.
export function usePlacementHistory(read: () => Pose | undefined, apply: (pose: Pose) => void) {
  const past = shallowRef<Pose[]>([]);
  const future = shallowRef<Pose[]>([]);
  let start: Pose | undefined;

  function begin() {
    start = read();
  }
  function finish() {
    const before = start;
    start = undefined;
    const after = read();
    if (!before || !after) return;
    if (
      JSON.stringify(before.height) === JSON.stringify(after.height) &&
      Math.abs(Math.sin((before.yaw - after.yaw) / 2)) < 1e-7 &&
      Math.hypot(before.aim.x - after.aim.x, before.aim.z - after.aim.z) < 1e-5
    )
      return;
    past.value = [...past.value.slice(-31), before];
    future.value = [];
  }
  function step(redo: boolean) {
    const [from, to] = redo ? [future, past] : [past, future];
    const pose = from.value.at(-1);
    const current = read();
    if (!pose || !current) return;
    start = undefined;
    from.value = from.value.slice(0, -1);
    to.value = [...to.value, current];
    apply(pose);
  }
  function clear() {
    start = undefined;
    past.value = [];
    future.value = [];
  }
  return {
    begin,
    finish,
    step,
    clear,
    canUndo: computed(() => !!past.value.length),
    canRedo: computed(() => !!future.value.length),
  };
}
