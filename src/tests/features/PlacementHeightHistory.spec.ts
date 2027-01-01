import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { usePlacementHistory } from '@/views/gui/usePlacementHistory';
it('undoes and redoes a height-only correction, and a new correction clears redo', () => {
  setActivePinia(createPinia());
  const h = useBuildHeightStore();
  h.enabled = true;
  h.resolve(10, 0);
  const history = usePlacementHistory(
    () => ({
      aim: { x: 0, z: 3 },
      yaw: 0,
      height: { mode: h.mode, level: h.level, reference: h.reference },
    }),
    (p) => h.$patch(p.height!)
  );
  history.begin();
  h.setBase(10.6, false);
  history.finish();
  expect(history.canUndo.value).toBe(true);
  history.step(false);
  expect(h.mode).toBe('ground');
  expect(history.canRedo.value).toBe(true);
  history.step(true);
  expect(h.level).toBe(10.6);
  history.step(false);
  history.begin();
  h.setBase(10.2, false);
  history.finish();
  expect(history.canRedo.value).toBe(false);
});
