import { nextTick } from 'vue';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render } from '@testing-library/vue';
import { useBuildingStore } from '@/stores/buildingStore';
import ExcavatorDrive from '@/views/gui/ExcavatorDrive.vue';
const cab = vi.hoisted(() => ({
  input: null as null | { throttle: number; turn: number; brake: boolean },
}));
vi.mock('@/services/ExcavatorCab', () => ({
  driveLock: () => null,
  enterExcavator: (
    _scene: unknown,
    _site: unknown,
    input: typeof cab.input,
    report: (r: unknown) => void
  ) => {
    cab.input = input;
    report({
      speed: 0,
      heading: 0,
      distance: 0,
      homeDistance: 0,
      regolith: 0,
      warning: '',
      issue: '',
    });
    return { close: () => undefined, toggleView: () => true };
  },
}));
beforeEach(() => {
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings = [
    {
      id: 'cab',
      blueprintId: 'excavator_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'driver',
    },
  ];
});
it('drives a focused Terr-C control through gamepad A Space holds and releases exactly that control', async () => {
  const view = render(ExcavatorDrive, { props: { id: 'cab', embedded: true } });
  await nextTick();
  const forward = view.getByRole('button', { name: 'Forward' });
  forward.focus();
  const event = (type: string) =>
    forward.dispatchEvent(
      new KeyboardEvent(type, { bubbles: true, cancelable: true, code: 'Space', key: ' ' })
    );
  event('keydown');
  expect(cab.input?.throttle).toBe(1);
  event('keyup');
  expect(cab.input?.throttle).toBe(0);
  event('keydown');
  forward.dispatchEvent(new FocusEvent('blur'));
  expect(cab.input?.throttle).toBe(0);
});
