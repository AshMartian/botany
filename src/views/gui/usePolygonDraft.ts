import { computed, ref } from 'vue';
import { MAX_CORNERS, outlineIssue } from '@/models/building/PadPolygon';
import type { Point2 } from '@/models/machines/Spatial';
const copy = (points: Point2[]) => points.map((p) => ({ x: p.x, z: p.z }));
/** Local editor history only; never rewinds terrain, material or simulation time. */
export function usePolygonDraft(initial: Point2[] = [], maxSpan = 18) {
  const points = ref(copy(initial)),
    snap = ref(false);
  const undoStack = ref<Point2[][]>([]),
    redoStack = ref<Point2[][]>([]);
  const issue = computed(() => outlineIssue(points.value, maxSpan));
  const mark = (p: Point2) => {
    const scale = snap.value ? 2 : 100;
    return { x: Math.round(p.x * scale) / scale, z: Math.round(p.z * scale) / scale };
  };
  function checkpoint(before = points.value) {
    undoStack.value = [...undoStack.value.slice(-31), copy(before)];
    redoStack.value = [];
  }
  function add(p: Point2) {
    if (points.value.length < MAX_CORNERS) {
      checkpoint();
      points.value.push(mark(p));
    }
  }
  function remove(index: number) {
    checkpoint();
    points.value.splice(index, 1);
  }
  function move(index: number, p: Point2) {
    points.value[index] = mark(p);
  }
  function undo() {
    const previous = undoStack.value.pop();
    if (previous) {
      redoStack.value.push(copy(points.value));
      points.value = previous;
    }
  }
  function redo() {
    const next = redoStack.value.pop();
    if (next) {
      undoStack.value.push(copy(points.value));
      points.value = next;
    }
  }
  return {
    points,
    snap,
    issue,
    mark,
    add,
    remove,
    move,
    checkpoint,
    undo,
    redo,
    canUndo: computed(() => undoStack.value.length > 0),
    canRedo: computed(() => redoStack.value.length > 0),
  };
}
