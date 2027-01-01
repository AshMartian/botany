import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { MeshBuilder, NullEngine, Scene, TransformNode } from '@babylonjs/core';
import { markRaw, nextTick } from 'vue';
import SpatialEditor from '@/views/gui/SpatialEditor.vue';

let surface: HTMLElement;
let scene: Scene;
beforeEach(() => {
  scene = new Scene(new NullEngine());
  vi.stubGlobal('scene', scene);
  surface = document.createElement('div');
  document.body.append(surface);
});
afterEach(() => {
  cleanup();
  scene.getEngine().dispose();
  surface.remove();
  vi.unstubAllGlobals();
});

const site = { id: 'house', blueprintId: 'habitat_dome_01', position: { x: 5, y: 2, z: 3 } };
const view = {
  viewportWidth: 700,
  screenPoint: ({ x, z }: { x: number; z: number }) => ({ x: 200 + x * 20, y: 200 + z * 20 }),
};
const bays = [
  { id: 'a', label: 'North', x: 1, z: 2, room: 0 },
  { id: 'b', label: 'South', x: -2, z: 4, room: 1 },
];
const args = () => ({
  title: 'Rooms',
  surface,
  site,
  view,
  revision: 0,
  points: bays,
  modelValue: 'a',
});
function element<T extends Element>(selector: string) {
  const found = document.querySelector<T>(selector);
  if (!found) throw Error('Missing ' + selector);
  return found;
}
const row = (id: string) => element<HTMLElement>('[data-spatial-row="' + id + '"]');
const label = (id: string) => element<HTMLElement>('[data-spatial-point="' + id + '"]');
const hit = (id: string) => element<SVGCircleElement>('[data-spatial-hit="' + id + '"]');
it('projects building-relative and world anchors through the live camera', async () => {
  const root = new TransformNode('placed_house_root', scene);
  root.position.set(3, 1, 4);
  root.rotation.y = Math.PI / 2;
  const { rerender } = render(SpatialEditor, {
    props: { ...args(), points: [bays[0], { ...bays[1], world: true }] },
  });
  expect(Number(hit('a').getAttribute('cx'))).toBeCloseTo(300);
  expect(Number(hit('b').getAttribute('cx'))).toBeCloseTo(160);
  expect(label('a').dataset.room).toBe('0');
  root.position.x += 2;
  await rerender({ revision: 1 });
  expect(Number(hit('a').getAttribute('cx'))).toBeCloseTo(340);
});
it('keeps hover, focus and selection distinct while glowing only the relevant mesh', async () => {
  const mesh = markRaw(MeshBuilder.CreateBox('room', {}, scene));
  const other = MeshBuilder.CreateBox('other', {}, scene);
  other.metadata = { buildingId: 'house' };
  const { emitted, unmount, rerender } = render(SpatialEditor, {
    props: { ...args(), points: [bays[0], { ...bays[1], meshes: [mesh] }] },
  });
  const scroll = vi.fn();
  row('b').scrollIntoView = scroll;
  await fireEvent.mouseEnter(hit('b'));
  expect(scroll).toHaveBeenCalled();
  expect(row('b').classList.contains('lit')).toBe(true);
  expect(row('a').getAttribute('aria-pressed')).toBe('true');
  expect(scene.meshes.filter((m) => m.name === 'drone-glow').map((m) => m.parent?.name)).toEqual([
    'room',
  ]);
  await rerender({ points: [bays[0], { ...bays[1], meshes: [markRaw(other)] }] });
  expect(scene.meshes.filter((m) => m.name === 'drone-glow').map((m) => m.parent?.name)).toEqual([
    'other',
  ]);
  await fireEvent.mouseLeave(hit('b'));
  expect(scene.getMeshByName('drone-glow')).toBeNull();
  await fireEvent.focus(row('a'));
  expect(label('a').classList.contains('lit')).toBe(true);
  await fireEvent.click(label('b'));
  expect(emitted().select).toEqual([['b']]);
  expect(emitted()['update:modelValue']).toEqual([['b']]);
  unmount();
  expect(scene.getMeshByName('drone-glow')).toBeNull();
  expect(surface.childElementCount).toBe(0);
});
it('keeps every dense plan target accessible without covering the floor in labels', async () => {
  const points = Array.from({ length: 18 }, (_, i) => ({
    id: '' + i,
    label: 'Desk ' + i,
    x: 2 * (i % 6),
    z: 2 * Math.floor(i / 6),
    disabled: i === 4,
  }));
  const { emitted } = render(SpatialEditor, { props: { ...args(), points, modelValue: '1' } });
  expect(surface.querySelectorAll('[data-spatial-point]')).toHaveLength(1);
  expect(surface.querySelectorAll('[data-spatial-hit]')).toHaveLength(18);
  await fireEvent.focus(row('4'));
  expect(label('4')).toBeTruthy();
  await fireEvent.click(label('4'));
  expect(emitted().select).toBeUndefined();
});
it('emits a single drop from label to room without a second click', async () => {
  const { emitted } = render(SpatialEditor, { props: { ...args(), draggable: true } });
  const a = label('a');
  a.setPointerCapture = vi.fn();
  const originalPick = Object.getOwnPropertyDescriptor(document, 'elementFromPoint');
  document.elementFromPoint = () => hit('b');
  try {
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'click']) {
      const event = new MouseEvent(type, {
        bubbles: true,
        clientX: type === 'pointerdown' ? 10 : 90,
        clientY: 30,
        detail: 1,
      });
      Object.defineProperty(event, 'pointerId', { value: 3 });
      await fireEvent(a, event);
    }
    expect(emitted().drop).toEqual([['a', 'b']]);
    expect(emitted().select).toBeUndefined();
  } finally {
    if (originalPick) Object.defineProperty(document, 'elementFromPoint', originalPick);
    else Reflect.deleteProperty(document, 'elementFromPoint');
  }
});

it('keeps phone scene handles reachable below a collapsed right inspector instead of treating it as a bottom dock', async () => {
  vi.stubGlobal('innerWidth', 344);
  vi.stubGlobal('innerHeight', 740);
  const world = document.createElement('div'),
    footer = document.createElement('footer');
  world.className = 'world has-inspector';
  footer.className = 'command-panel minimized';
  document.body.append(world);
  world.append(surface, footer);
  vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue({
    x: 8,
    y: 68,
    left: 8,
    top: 68,
    right: 336,
    bottom: 150,
    width: 328,
    height: 82,
    toJSON: () => ({}),
  });
  const ui = render(SpatialEditor, {
    container: footer,
    props: {
      ...args(),
      inspector: true,
      labels: 'all',
      view: { viewportWidth: 344, screenPoint: () => ({ x: 172, y: 350 }) },
    },
  });
  await nextTick();
  try {
    expect(surface.querySelector('[data-spatial-point="a"]')).not.toBeNull();
    await fireEvent.click(label('a'));
    expect(ui.emitted().select).toEqual([['a']]);

    // A taller port panel leaves just one row below it. Keep the selected
    // label and the full list of actions without stacking duplicate labels.
    vi.spyOn(footer, 'getBoundingClientRect').mockReturnValue(new DOMRect(8, 68, 328, 536));
    const points = [...bays, { ...bays[0], id: 'c', label: 'West' }];
    await ui.rerender({ inspector: false, points, revision: 1 });
    expect(surface.querySelectorAll('[data-spatial-point]')).toHaveLength(1);
    expect(label('a').getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(row('b'));
    expect(ui.emitted().select).toEqual([['a'], ['b']]);
  } finally {
    ui.unmount();
    world.remove();
  }
});

it('leaves native taps on projected controls uncancelled while terrain gestures stay guarded', () => {
  surface.addEventListener('touchend', (event) => event.preventDefault());
  render(SpatialEditor, { props: args() });
  const tap = (node: Element) =>
    node.dispatchEvent(new Event('touchend', { bubbles: true, cancelable: true }));
  expect(tap(label('a'))).toBe(true);
  expect(tap(hit('a'))).toBe(true);
  expect(tap(surface)).toBe(false);
});
