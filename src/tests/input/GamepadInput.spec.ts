import { render } from '@testing-library/vue';
import { defineComponent, ref, nextTick } from 'vue';
import ToolSettingsOverlay from '@/views/gui/ToolSettingsOverlay.vue';
import QuantityControl from '@/views/gui/QuantityControl.vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3 } from '@babylonjs/core';
import {
  GamepadInput,
  gamepadMenuActive,
  gamepadSelectButton,
  gamepadUI,
  activateMenu,
  finishGamepadText,
  navigateMenu,
} from '@/services/GamepadInput';
import { padButtons } from '@/models/ControlBindings';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { crosshairService } from '@/services/CrosshairService';
let input: GamepadInput, now: number;
const pad = {
  index: 0,
  connected: true,
  mapping: 'standard',
  buttons: Array.from({ length: 16 }, () => ({ pressed: false })),
  axes: [0, 0, 0, 0],
};
const sample = () => input.sample(pad as unknown as Gamepad, (now += 16));
const tap = (i: number) => {
  pad.buttons[i].pressed = true;
  sample();
  pad.buttons[i].pressed = false;
  sample();
};
beforeEach(() => {
  setActivePinia(createPinia());
  useAppStore().currentPage = 'LevelPage';
  const p = usePlayerStore();
  p.setPlayerId('p');
  p.addPlayer('p', Color3.White());
  input = new GamepadInput();
  now = 0;
  pad.axes.fill(0);
  pad.buttons.forEach((b) => (b.pressed = false));
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  sample();
});
afterEach(() => {
  input.stop();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});
it('moves, looks and jumps; releases on menu entry and disconnect cleanup', () => {
  const rotate = vi.spyOn(usePlayerStore(), 'setRotate');
  pad.axes = [0.5, -1, 0.7, 0];
  pad.buttons[0].pressed = true;
  sample();
  expect(usePlayerStore().selfPlayer?.move.forward).toMatchObject({
    front: true,
    right: true,
    isMoving: true,
  });
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(true);
  expect(rotate).toHaveBeenCalled();
  tap(9);
  expect(useAppStore().menuOpen).toBe(true);
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(false);
  input.stop();
  expect(useMachineControlsStore().connected).toBe(false);
});
it('does not activate a held button on connect and toggles the pack with View', () => {
  input.stop();
  pad.buttons[8].pressed = true;
  sample();
  sample();
  expect(useInventoryStore().isOpen).toBe(false);
  pad.buttons[8].pressed = false;
  sample();
  tap(8);
  expect(useInventoryStore().isOpen).toBe(true);
  tap(8);
  expect(useInventoryStore().isOpen).toBe(false);
});
it('recognizes Sony controllers for PlayStation action glyphs', () => {
  input.stop();
  input.sample(
    { ...pad, id: 'DualSense Wireless Controller (Vendor: 054c)' } as unknown as Gamepad,
    (now += 16)
  );
  expect(gamepadUI.family).toBe('playstation');
});
it('holds and releases primary actions without requiring a machine target', () => {
  const begin = vi.spyOn(crosshairService, 'beginHold').mockReturnValue(true);
  const end = vi.spyOn(crosshairService, 'endHold');
  pad.buttons[7].pressed = true;
  sample();
  sample();
  expect(begin).toHaveBeenCalledExactlyOnceWith('pad:7', 'F');
  pad.buttons[7].pressed = false;
  sample();
  expect(end).toHaveBeenCalledWith('pad:7');
});
it('browses only the current menu, skips disabled controls and activates once', () => {
  document.body.innerHTML =
    '<button id="outside">World</button><div role="dialog"><button id="one">First</button><button disabled>Skip</button><button id="two">Second</button></div>';
  useAppStore().menuOpen = true;
  const action = vi.fn();
  document.getElementById('two')!.onclick = action;
  navigateMenu('Down');
  expect(document.activeElement?.id).toBe('one');
  tap(13);
  expect(document.activeElement?.id).toBe('two');
  tap(0);
  expect(action).toHaveBeenCalledTimes(1);
  tap(13);
  expect(document.activeElement?.id).toBe('one');
});
it('keeps nonmodal catalog previews from trapping the tile Build action', async () => {
  document.body.innerHTML =
    '<button id="tile" aria-controls="details">Replicator</button><button id="build">Build</button><section id="details" class="catalog-popover" role="dialog" aria-modal="false"><button>Close details</button></section>';
  document.getElementById('tile')!.focus();
  await navigateMenu('Next');
  expect(document.activeElement?.id).toBe('build');
});
it('includes teleported companion details without escaping a modal inspector', async () => {
  document.body.innerHTML =
    '<button id="world">World</button><section role="dialog"><button id="tile" aria-controls="details">Recipe</button><button id="build">Craft</button></section><section id="details" class="catalog-popover" role="dialog" aria-modal="false"><input id="quantity" type="number" value="1" min="1" max="3" /></section>';
  document.getElementById('build')!.focus();
  await navigateMenu('Next');
  expect(document.activeElement?.id).toBe('quantity');
  await navigateMenu('Right');
  expect((document.activeElement as HTMLInputElement).value).toBe('2');
  await navigateMenu('Next');
  expect(document.activeElement?.id).toBe('tile');
});
it('adjusts a range without firing gameplay and edits or cancels text', async () => {
  document.body.innerHTML =
    '<div role="dialog"><input id="range" type="range" min="0" max="10" value="3"><input id="text" value="Colony"></div>';
  const range = document.getElementById('range') as HTMLInputElement;
  const change = vi.fn();
  range.onchange = change;
  range.focus();
  await navigateMenu('Right');
  expect(range.value).toBe('4');
  expect(change).toHaveBeenCalledTimes(1);
  const text = document.getElementById('text') as HTMLInputElement;
  text.focus();
  activateMenu();
  gamepadUI.draft = 'Mars';
  await finishGamepadText(false);
  expect(text.value).toBe('Colony');
  activateMenu();
  gamepadUI.draft = 'Mars';
  await finishGamepadText(true);
  expect(text.value).toBe('Mars');
  expect(document.activeElement).toBe(text);
});
it('keeps a configured console button as the close action', () => {
  useMachineStore().isOpen = true;
  const escape = vi.fn((e: Event) => e.preventDefault());
  document.body.addEventListener('keydown', escape, { once: true });
  tap(7);
  expect(escape).toHaveBeenCalledTimes(1);
});

it('cancels a controller drag on disconnect rather than committing its drop', () => {
  const pointer = class extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  };
  vi.stubGlobal('PointerEvent', pointer);
  const surface = document.createElement('div');
  document.body.append(surface);
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => surface });
  const down = vi.fn(),
    up = vi.fn(),
    cancel = vi.fn();
  surface.addEventListener('pointerdown', down);
  surface.addEventListener('pointerup', up);
  surface.addEventListener('pointercancel', cancel);
  tap(11);
  pad.buttons[6].pressed = true;
  sample();
  sample();
  expect(down).toHaveBeenCalledTimes(1);
  input.stop();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(up).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
it('uses the configured console button without jumping or selecting a different action', () => {
  useMachineStore().isOpen = true;
  useMachineControlsStore().bindings.pad.F = 'A';
  const escape = vi.fn((e: Event) => e.preventDefault());
  document.body.addEventListener('keydown', escape, { once: true });
  tap(0);
  expect(escape).toHaveBeenCalledTimes(1);
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(false);
});

it('returns from a construction inspector with its opening gamepad action', () => {
  const buildings = useBuildingStore();
  vi.spyOn(crosshairService, 'beginHold').mockImplementation(() => {
    buildings.enterWorldBuild('hologram');
    return true;
  });
  tap(7);
  expect(buildings.worldBuild?.focusId).toBe('hologram');
  const escape = vi.fn((e: Event) => {
    e.preventDefault();
    buildings.exitWorldBuild();
  });
  document.body.addEventListener('keydown', escape, { once: true });
  tap(7);
  expect(escape).toHaveBeenCalledTimes(1);
  expect(buildings.worldBuild).toBeNull();
});
it('selects once with RT in an A-owned world menu and consumes the closing press', () => {
  const buildings = useBuildingStore();
  useMachineControlsStore().bindings.pad.F = 'A';
  buildings.enterWorldBuild('connection');
  gamepadUI.opener = { menu: buildings.worldBuild!, pad: 0 };
  document.body.innerHTML =
    '<section role="dialog" data-testid="world-build-view"><button id="zoom">Zoom</button><button id="done" data-gamepad-close>Done</button></section>';
  const button = document.getElementById('zoom')!;
  const activate = vi.fn();
  button.onclick = activate;
  button.focus();
  expect(gamepadSelectButton()).toBe('RT');
  pad.buttons[7].pressed = true;
  sample();
  sample();
  pad.buttons[7].pressed = false;
  sample();
  expect(activate).toHaveBeenCalledTimes(1);
  const close = vi.fn(() => {
    buildings.exitWorldBuild();
    button.parentElement!.remove();
  });
  const done = document.getElementById('done') as HTMLButtonElement;
  done.onclick = close;
  done.disabled = true;
  tap(0);
  expect(close).not.toHaveBeenCalled();
  expect(buildings.worldBuild).not.toBeNull();
  done.disabled = false;
  pad.buttons[0].pressed = true;
  sample();
  sample();
  sample();
  expect(close).toHaveBeenCalledTimes(1);
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(false);
  pad.buttons[0].pressed = false;
  sample();
  tap(0);
  expect(gamepadUI.opener).toBeNull();
});
it('dismisses a covering catalog before using the world Done action', () => {
  const buildings = useBuildingStore();
  buildings.enterWorldBuild('connection');
  gamepadUI.opener = { menu: buildings.worldBuild!, pad: 0 };
  document.body.innerHTML =
    '<section data-testid="world-build-view" inert><button data-gamepad-close>Done</button></section><div role="dialog" id="catalog"><button id="close">Close catalog</button></div>';
  const world = document.querySelector<HTMLElement>('section')!;
  const done = vi.fn(() => buildings.exitWorldBuild());
  world.querySelector<HTMLButtonElement>('button')!.onclick = done;
  const catalog = document.getElementById('catalog')!;
  catalog.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).code !== 'Escape') return;
    event.preventDefault();
    catalog.remove();
    world.removeAttribute('inert');
  });
  document.getElementById('close')!.focus();
  tap(0);
  expect(catalog.isConnected).toBe(false);
  expect(done).not.toHaveBeenCalled();
  expect(buildings.worldBuild).not.toBeNull();
  tap(0);
  expect(done).toHaveBeenCalledTimes(1);
  expect(buildings.worldBuild).toBeNull();
});
it.each(padButtons)('consumes mapped %s close before Back, navigation or pointer drag', (name) => {
  const index = padButtons.indexOf(name);
  const buildings = useBuildingStore();
  buildings.enterWorldBuild('connection');
  gamepadUI.opener = { menu: buildings.worldBuild!, pad: index };
  document.body.innerHTML =
    '<canvas id="canvas" tabindex="0"></canvas><button id="outside">Unrelated</button><section data-testid="world-build-view"><button data-gamepad-close>Done</button></section>';
  const canvas = document.getElementById('canvas')!;
  const world = document.querySelector('section')!;
  const done = vi.fn(() => {
    buildings.exitWorldBuild();
    world.remove();
    canvas.focus();
  });
  world.querySelector<HTMLButtonElement>('button')!.onclick = done;
  const pointer = vi.spyOn(input as any, 'point');
  gamepadUI.pointer = true;
  pad.buttons[index].pressed = true;
  sample();
  expect(done).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(canvas);
  expect(pointer).not.toHaveBeenCalled();
  gamepadUI.pointer = false;
  sample();
  sample();
  expect(done).toHaveBeenCalledTimes(1);
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(false);
  pad.buttons[index].pressed = false;
  sample();
});
it('keeps selection tied to its world object and restores text and placement ownership', () => {
  const buildings = useBuildingStore();
  useMachineControlsStore().bindings.pad.F = 'A';
  buildings.enterWorldBuild('connection');
  expect(gamepadSelectButton()).toBe('A');
  const menu = buildings.worldBuild!;
  gamepadUI.opener = { menu, pad: 0 };
  expect(gamepadSelectButton()).toBe('RT');
  gamepadUI.editing = document.createElement('input');
  expect(gamepadSelectButton()).toBe('A');
  gamepadUI.editing = null;
  buildings.isPlacing = true;
  expect(gamepadSelectButton()).toBe('A');
  sample();
  expect(gamepadUI.opener).toBeNull();
  buildings.isPlacing = false;
  expect(gamepadSelectButton()).toBe('A');
  buildings.exitWorldBuild();
  buildings.enterWorldBuild('different-connection');
  gamepadUI.opener = { menu, pad: 0 };
  expect(gamepadSelectButton()).toBe('A');
  sample();
  expect(gamepadUI.opener).toBeNull();
});
it('holds an alternate RT confirmation until RT releases or the pad resets', () => {
  useMachineStore().isOpen = true;
  useMachineControlsStore().bindings.pad.F = 'A';
  document.body.innerHTML =
    '<section role="dialog"><button data-gamepad-hold>Drive</button></section>';
  const button = document.querySelector('button')!;
  const down = vi.fn(),
    up = vi.fn();
  button.addEventListener('keydown', (event) => {
    if (event.code === 'Space') {
      event.preventDefault();
      down();
    }
  });
  button.addEventListener('keyup', (event) => {
    if (event.code === 'Space') up();
  });
  button.focus();
  pad.buttons[7].pressed = true;
  sample();
  sample();
  expect(down).toHaveBeenCalledTimes(1);
  expect(up).not.toHaveBeenCalled();
  pad.buttons[7].pressed = false;
  sample();
  expect(up).toHaveBeenCalledTimes(1);
  pad.buttons[7].pressed = true;
  sample();
  input.stop();
  expect(up).toHaveBeenCalledTimes(2);
});
it('does not turn a held native menu confirmation into a field jump', () => {
  const app = useAppStore();
  app.setMenuOpen(true);
  document.body.innerHTML = '<section role="dialog"><button>Resume</button></section>';
  const button = document.querySelector('button')!;
  const click = vi.fn(() => {
    app.setMenuOpen(false);
    button.parentElement!.remove();
  });
  button.onclick = click;
  button.focus();
  pad.buttons[0].pressed = true;
  sample();
  sample();
  expect(click).toHaveBeenCalledTimes(1);
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(false);
  pad.buttons[0].pressed = false;
  sample();
  pad.buttons[0].pressed = true;
  sample();
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(true);
});
it('ignores a jump button already held when the pad connects', () => {
  input.stop();
  pad.buttons[0].pressed = true;
  sample();
  sample();
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(false);
  pad.buttons[0].pressed = false;
  sample();
  pad.buttons[0].pressed = true;
  sample();
  expect(usePlayerStore().selfPlayer?.move.jump).toBe(true);
});

it('does not dispatch a setting write when a bounded adjustment cannot change it', () => {
  document.body.innerHTML = '<input type="range" min="0" max="10" value="10">';
  const field = document.querySelector('input')!;
  field.focus();
  const change = vi.fn();
  field.addEventListener('change', change);
  navigateMenu('Right');
  expect(field.value).toBe('10');
  expect(change).not.toHaveBeenCalled();
});

it('commits controller quantity edits after the real parent v-model reaches the shared control', async () => {
  const quantity = ref(3),
    commit = vi.fn();
  const view = render(
    defineComponent({
      components: { QuantityControl },
      setup: () => ({ quantity, commit }),
      template:
        '<QuantityControl v-model="quantity" label="Batches" :min="1" :max="10" @commit="commit" />',
    })
  );
  const field = view.getByRole('spinbutton', { name: 'Batches' }) as HTMLInputElement;
  field.focus();
  await navigateMenu('Right');
  expect(quantity.value).toBe(4);
  expect(commit).toHaveBeenCalledExactlyOnceWith(4);
  activateMenu(field);
  gamepadUI.draft = '9';
  await finishGamepadText(true);
  expect(quantity.value).toBe(9);
  expect(field.value).toBe('9');
  expect(commit).toHaveBeenLastCalledWith(9);
  expect(commit).toHaveBeenCalledTimes(2);
});
it('opens a nonmodal tool panel into exclusive controller navigation and returns with Back', () => {
  document.body.innerHTML =
    '<aside class="tool-overlay"><button class="tool-title" aria-expanded="false">Tool</button><input type="range" value="2"></aside>';
  const title = document.querySelector('button')!;
  title.onclick = () =>
    title.setAttribute('aria-expanded', String(title.getAttribute('aria-expanded') !== 'true'));
  pad.buttons[15].pressed = true;
  sample();
  sample();
  sample();
  expect(document.activeElement).toBe(title);
  pad.buttons[15].pressed = false;
  sample();
  expect(title.getAttribute('aria-expanded')).toBe('true');
  expect(gamepadUI.scope).toBe(title.parentElement);
  pad.axes[1] = -1;
  sample();
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
  pad.axes[1] = 0;
  tap(1);
  expect(gamepadUI.scope).toBeNull();
  expect(title.getAttribute('aria-expanded')).toBe('false');
});

it('keeps the real tool controls rendered while controller navigation owns them', async () => {
  const inventory = useInventoryStore(),
    item = inventory.createItemFromId('auger');
  if (!item) throw Error('Missing auger fixture');
  inventory.items = [{ ...item, stackId: 'tool-fixture', position: { type: 'hotbar', index: 0 } }];
  inventory.setActiveHotbarSlot(0);
  const view = render(ToolSettingsOverlay);
  gamepadUI.active = true;
  await nextTick();
  expect(view.container.querySelector('.tool-title [data-button=Right]')).not.toBeNull();
  expect(view.container.textContent).not.toContain('F · Bore');
  expect(view.getByRole('slider', { name: 'Dig radius' })).toBeTruthy();
  tap(15);
  await nextTick();
  expect(view.getByRole('slider', { name: 'Dig radius' })).toBeTruthy();
  expect(gamepadUI.scope?.isConnected).toBe(true);
  expect(view.container.querySelector('.tool-title [data-button=Right]')).toBeNull();
  tap(1);
  await nextTick();
  expect(gamepadUI.scope).toBeNull();
});

it('releases a tool scope destroyed by the mission menu so walking resumes', async () => {
  const inventory = useInventoryStore(),
    item = inventory.createItemFromId('auger');
  if (!item) throw Error('Missing auger fixture');
  inventory.items = [
    { ...item, stackId: 'tool-menu-fixture', position: { type: 'hotbar', index: 0 } },
  ];
  inventory.setActiveHotbarSlot(0);
  const view = render(ToolSettingsOverlay);
  tap(15);
  await nextTick();
  expect(gamepadUI.scope?.isConnected).toBe(true);
  tap(9);
  await nextTick();
  expect(view.queryByRole('slider', { name: 'Dig radius' })).toBeNull();
  tap(9);
  await nextTick();
  expect(useAppStore().menuOpen).toBe(false);
  expect(gamepadUI.scope).toBeNull();
  pad.axes[1] = -1;
  sample();
  expect(usePlayerStore().selfPlayer?.move.forward.front).toBe(true);
});

it('holds only declared cab controls with A and keeps ordinary activation away from gameplay Space', () => {
  document.body.innerHTML =
    '<div role="dialog"><button data-gamepad-hold id="drive">Drive</button><button id="ordinary">Choose</button></div>';
  useAppStore().menuOpen = true;
  const drive = document.getElementById('drive')!,
    ordinary = document.getElementById('ordinary')!;
  const down = vi.fn(),
    up = vi.fn(),
    click = vi.fn();
  drive.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).code === 'Space') {
      e.preventDefault();
      down();
    }
  });
  drive.addEventListener('keyup', (e) => {
    if ((e as KeyboardEvent).code === 'Space') up();
  });
  ordinary.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).code === 'Space') throw Error('Gameplay Space leaked');
  });
  ordinary.onclick = click;
  drive.focus();
  pad.buttons[0].pressed = true;
  sample();
  sample();
  expect(down).toHaveBeenCalledTimes(1);
  pad.buttons[0].pressed = false;
  sample();
  expect(up).toHaveBeenCalledTimes(1);
  ordinary.focus();
  tap(0);
  expect(click).toHaveBeenCalledTimes(1);
});

it('records keyboard menu entry after native capture and bubble handlers complete', () => {
  vi.useFakeTimers();
  input.start();
  const buildings = useBuildingStore();
  const open = (event: KeyboardEvent) => {
    if (event.code === 'KeyF') buildings.enterWorldBuild('worksite');
  };
  document.addEventListener('keydown', open, { once: true });
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyF', key: 'f' })
  );
  vi.advanceTimersByTime(0);
  expect(buildings.worldBuild?.focusId).toBe('worksite');
  const close = (event: KeyboardEvent) => {
    if (event.code === 'Escape') {
      event.preventDefault();
      buildings.exitWorldBuild();
    }
  };
  document.addEventListener('keydown', close, { once: true });
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyF', key: 'f' })
  );
  expect(buildings.worldBuild).toBeNull();
  input.stop();
  vi.useRealTimers();
});

it('does not turn native Enter activation into a world-menu close shortcut', () => {
  vi.useFakeTimers();
  input.start();
  const buildings = useBuildingStore();
  const open = document.createElement('button');
  open.onclick = () => buildings.enterWorldBuild('connection');
  const next = document.createElement('button'),
    choose = vi.fn();
  next.onclick = choose;
  document.body.append(open, next);
  const escape = vi.fn((event: KeyboardEvent) => {
    if (event.code === 'Escape') {
      event.preventDefault();
      buildings.exitWorldBuild();
    }
  });
  document.body.addEventListener('keydown', escape);
  try {
    activateMenu(open);
    vi.advanceTimersByTime(0);
    expect(buildings.worldBuild?.focusId).toBe('connection');
    expect(gamepadUI.opener).toBeNull();
    activateMenu(next);
    expect(choose).toHaveBeenCalledTimes(1);
    expect(buildings.worldBuild?.focusId).toBe('connection');
    expect(escape.mock.calls.some(([event]) => event.code === 'Escape')).toBe(false);
  } finally {
    document.body.removeEventListener('keydown', escape);
    input.stop();
    vi.useRealTimers();
  }
});

it('shares menu context with action prompts, including pointer and software keyboard', () => {
  expect(gamepadMenuActive()).toBe(false);
  gamepadUI.pointer = true;
  expect(gamepadMenuActive()).toBe(true);
  gamepadUI.pointer = false;
  useAppStore().setMenuOpen(true);
  expect(gamepadMenuActive()).toBe(true);
  useAppStore().setMenuOpen(false);
  gamepadUI.editing = document.createElement('input');
  expect(gamepadMenuActive()).toBe(true);
  gamepadUI.editing = null;
  expect(gamepadMenuActive()).toBe(false);
});

it('retains scanner range information while removing keyboard-only controller guidance', async () => {
  const inventory = useInventoryStore(),
    item = inventory.createItemFromId('scanner');
  if (!item) throw Error('Missing scanner fixture');
  inventory.items = [
    { ...item, stackId: 'scanner-fixture', position: { type: 'hotbar', index: 0 } },
  ];
  inventory.setActiveHotbarSlot(0);
  gamepadUI.active = true;
  const view = render(ToolSettingsOverlay);
  expect(view.container.textContent).toContain('24 m ore sweep');
  expect(view.container.textContent).not.toContain('F ·');
  useSurveyToolStore().mode = 'Directional';
  await nextTick();
  expect(view.container.textContent).toContain('48 m / 30° cone');
  expect(view.container.textContent).not.toContain('R changes mode');
});
