import { socialState, performEmote, emoteSlot } from './shared/SocialClient';
import { EMOTES } from './shared/SocialTypes';
import { sharedActive } from './shared/WorldScope';
import { nextTick } from 'vue';
import { gamepadUI } from './GamepadState';
export { gamepadUI } from './GamepadState';
import { GAMEPAD_POINTER_ID } from './ControlPointer';
import { useAppStore } from '@/stores/appStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { isMovementBlocked } from '@/models/playerSelf/ControllerJoystick';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { crosshairService } from './CrosshairService';

// One context predicate for routing and the prompts describing that routing.
export function gamepadMenuActive(): boolean {
  const app = useAppStore();
  return !!(
    app.cinematicActive ||
    gamepadUI.pointer ||
    useMachineStore().isOpen ||
    app.currentPage !== 'LevelPage' ||
    isMovementBlocked() ||
    app.touchNavigationOpen ||
    gamepadUI.editing
  );
}

function worldMenuContext(): object | string | null {
  const buildings = useBuildingStore();
  if (useAppStore().currentPage !== 'LevelPage' || buildings.isPlacing) return null;
  return buildings.worldBuild ?? (buildings.isBuildModeActive ? 'catalog' : null);
}
function gamepadCloseButton(): number | undefined {
  if (
    gamepadUI.editing ||
    useAppStore().currentPage !== 'LevelPage' ||
    useBuildingStore().isPlacing
  )
    return;
  if (useMachineStore().isOpen) {
    const index = names.indexOf(useMachineControlsStore().bindings.pad.F);
    return index >= 0 ? index : undefined;
  }
  const menu = worldMenuContext();
  if (menu && gamepadUI.opener?.menu === menu) return gamepadUI.opener.pad;
}
/** Routing and artwork consume the same current menu ownership. */
export function gamepadSelectButton(): 'A' | 'RT' {
  return gamepadCloseButton() === 0 ? 'RT' : 'A';
}
/** The current dismissal binding also owns conflicting pointer gestures. */
export function gamepadCloseBinding(): string | undefined {
  const button = gamepadCloseButton();
  return button === undefined ? undefined : names[button];
}

const names = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'View',
  'Menu',
  'L3',
  'R3',
  'Up',
  'Down',
  'Left',
  'Right',
];
const candidates =
  'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],summary,[role=button],[tabindex]:not([tabindex="-1"])';
export function visibleControl(el: HTMLElement): boolean {
  if (
    el.matches(':disabled') ||
    !el.getClientRects().length ||
    el.closest('[inert],[aria-hidden="true"],[aria-disabled="true"]') ||
    getComputedStyle(el).visibility === 'hidden'
  )
    return false;
  for (
    let p = el.parentElement?.closest('details:not([open])');
    p;
    p = p.parentElement?.closest('details:not([open])')
  )
    if (!p.querySelector(':scope > summary')?.contains(el)) return false;
  return true;
}
function layer(el: Element): number {
  let z = 0;
  for (let p: Element | null = el; p; p = p.parentElement)
    z = Math.max(z, Number(getComputedStyle(p).zIndex) || 0);
  return z;
}
export function menuRoot(): HTMLElement {
  if (gamepadUI.editing) {
    const keyboard = document.querySelector<HTMLElement>('.gamepad-keyboard');
    if (keyboard) return keyboard;
  }
  const layers = Array.from(
    document.querySelectorAll<HTMLElement>(
      '[role=dialog]:not(.catalog-popover),[role=listbox],[role=menu],[data-testid=borer-cab]:not(.embedded),.inventory-panel,.building-drawer,.mission-menu,#settings_page'
    )
  )
    .filter(visibleControl)
    .sort((a, b) => layer(a) - layer(b));
  return layers.at(-1) ?? (gamepadUI.scope?.isConnected ? gamepadUI.scope : document.body);
}
// Catalog details are a nonmodal companion to their tile. Keep the tile's paid
// action and other choices reachable, including when details teleport out of a
// machine inspector. A true modal/listbox still owns its own navigation layer.
function companionPanels(root: HTMLElement): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.catalog-popover[id]')).filter(
    (panel) =>
      visibleControl(panel) &&
      Array.from(root.querySelectorAll('[aria-controls]')).some(
        (anchor) => anchor.getAttribute('aria-controls') === panel.id
      )
  );
}
function inMenu(root: HTMLElement, element: HTMLElement): boolean {
  return root.contains(element) || companionPanels(root).some((panel) => panel.contains(element));
}
function key(target: EventTarget, code: string, name = code, down = true): boolean {
  return !target.dispatchEvent(
    new KeyboardEvent(down ? 'keydown' : 'keyup', {
      bubbles: true,
      cancelable: true,
      code,
      key: name,
    })
  );
}
const fieldCommits = new WeakMap<HTMLElement, number>();
async function commitField(field: HTMLInputElement | HTMLTextAreaElement, blur = false) {
  const revision = (fieldCommits.get(field) ?? 0) + 1;
  fieldCommits.set(field, revision);
  const value = field.value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  // Shared Vue controls normalize props on change. Let v-model reach the child
  // before committing, and discard a stale completion after another edit.
  await nextTick();
  if (!field.isConnected || fieldCommits.get(field) !== revision || field.value !== value) return;
  field.dispatchEvent(new Event('change', { bubbles: true }));
  if (blur) {
    await nextTick();
    if (field.isConnected && fieldCommits.get(field) === revision)
      field.dispatchEvent(new FocusEvent('blur'));
  }
}
export async function navigateMenu(direction: string): Promise<void> {
  const root = menuRoot(),
    active = document.activeElement as HTMLElement | null;
  if (
    active &&
    inMenu(root, active) &&
    active.matches('input[type=range],input[type=number]') &&
    ['Left', 'Right'].includes(direction)
  ) {
    const field = active as HTMLInputElement;
    if (field.readOnly) return;
    const before = field.value;
    try {
      direction === 'Right' ? field.stepUp() : field.stepDown();
    } catch {
      return;
    }
    if (field.value !== before) {
      await commitField(field);
    }
    return;
  }
  // Let the shared picker/tab implementations own their active descendant and drafts.
  if (
    active &&
    (inMenu(root, active) ||
      (active.getAttribute('aria-expanded') === 'true' &&
        active.getAttribute('aria-controls') === root.id)) &&
    active.matches('[role=combobox],[role=tab]') &&
    !['Next', 'Previous'].includes(direction)
  ) {
    if (key(active, 'Arrow' + direction, 'Arrow' + direction)) return;
  }
  const items = Array.from(
    new Set(
      [root, ...companionPanels(root)].flatMap((panel) =>
        Array.from(panel.querySelectorAll<HTMLElement>(candidates))
      )
    )
  ).filter(visibleControl);
  if (!items.length) return;
  const index = active ? items.indexOf(active) : -1;
  let next =
    items[
      (index + (['Up', 'Left', 'Previous'].includes(direction) ? -1 : 1) + items.length) %
        items.length
    ];
  if (index < 0) next = items[0];
  // Directional navigation follows the rendered grid. Bumpers always traverse
  // document order, including controls below the fold.
  if (index >= 0 && ['Left', 'Right', 'Up', 'Down'].includes(direction)) {
    const r = items[index].getBoundingClientRect();
    const horizontal = direction === 'Left' || direction === 'Right';
    const sign = direction === 'Right' || direction === 'Down' ? 1 : -1;
    const scored = items
      .filter((e) => e !== active)
      .map((e) => {
        const q = e.getBoundingClientRect();
        const dx = q.x + q.width / 2 - r.x - r.width / 2;
        const dy = q.y + q.height / 2 - r.y - r.height / 2;
        return { e, along: (horizontal ? dx : dy) * sign, across: Math.abs(horizontal ? dy : dx) };
      })
      .filter((q) => q.along > 1);
    scored.sort((a, b) => a.along + a.across * 3 - b.along - b.across * 3);
    next = scored[0]?.e ?? next;
  }

  next.focus({ preventScroll: true });
  next.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}
export function activateMenu(target = document.activeElement as HTMLElement | null): void {
  if (!target || target === document.body || !visibleControl(target)) {
    navigateMenu('Next');
    return;
  }
  if (
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
    target.readOnly
  )
    return;
  if (
    target.matches(
      'input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea'
    )
  ) {
    target.focus({ preventScroll: true });
    gamepadUI.pointer = false;
    gamepadUI.editing = target as HTMLInputElement;
    gamepadUI.draft = gamepadUI.editing.value;
    return;
  }
  if (target.matches('[role=option]')) {
    target.click();
    return;
  }
  if (key(target, 'Enter', 'Enter')) return;
  if (target instanceof HTMLSelectElement) {
    const options = Array.from(target.options).filter((o) => !o.disabled);
    const i = options.findIndex((o) => o.selected);
    target.value = options[(i + 1) % options.length]?.value ?? target.value;
    target.dispatchEvent(new Event('change', { bubbles: true }));
  } else target.click();
}
export async function finishGamepadText(save: boolean) {
  const field = gamepadUI.editing;
  gamepadUI.editing = null;
  if (!field?.isConnected) return;
  if (save && field.value !== gamepadUI.draft) {
    field.value =
      field.maxLength >= 0 ? gamepadUI.draft.slice(0, field.maxLength) : gamepadUI.draft;
    await commitField(field, true);
  }
  field.focus({ preventScroll: true });
}
export class GamepadInput {
  private frame = 0;
  private previous: boolean[] | null = null;
  private suppressed = new Set<number>();
  private index: number | null = null;
  private last = 0;
  private repeat = '';
  private repeatAt = 0;
  private moving = false;
  private socialRelease = false;
  private heldActions = new Set<string>();
  private drag: Element | null = null;
  private heldMenu: { element: HTMLElement; button: number } | null = null;
  private menuOwned = false;
  private flightKeys = new Set<string>();
  private started = false;
  private openerTimer: ReturnType<typeof setTimeout> | undefined;
  start() {
    if (this.started) return;
    this.started = true;
    window.addEventListener('keydown', this.menuToggle, true);
    window.addEventListener('blur', this.reset);
    window.addEventListener('pointerdown', this.physicalInput, true);
    document.addEventListener('visibilitychange', this.hidden);
    this.frame = requestAnimationFrame(this.tick);
  }
  private physicalInput = (event: Event) => {
    if (!event.isTrusted || gamepadUI.editing) return;
    gamepadUI.active = false;
    gamepadUI.scope = null;
    if (gamepadUI.pointer) {
      this.release();
      gamepadUI.pointer = false;
    }
  };
  private menuToggle = (event: KeyboardEvent) => {
    this.physicalInput(event);
    if (gamepadUI.editing) return;
    // Vehicle/cab controls own their advertised physical keys until exited.
    if (
      document.querySelector(
        '[data-testid=excavator-cab],[data-testid=borer-cab],[data-testid=terr-c-control]'
      )
    )
      return;
    const closedPicker =
      event.target instanceof Element &&
      event.target.matches('button[role=combobox][aria-expanded=false]');
    if (
      !acceptsShortcut(event) &&
      !(
        closedPicker &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey
      )
    )
      return;
    const code = gameplayCode(event),
      binding = useMachineControlsStore().bindings.key.F;
    const before = worldMenuContext();
    if (
      (useMachineStore().isOpen &&
        !useBuildingStore().isPlacing &&
        binding &&
        code === 'Key' + binding) ||
      (before && gamepadUI.opener?.menu === before && gamepadUI.opener.key === code)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) this.closeConsole();
      return;
    }
    // Native activation can open a world screen too. Enter/Space keep their
    // normal selection/hold role there rather than becoming a close shortcut.
    if (event.repeat || code === 'Enter' || code === 'Space') return;
    // Record the actual opening input after the existing shortcut/interaction
    // handlers run. A later placement command owns F again, never this toggle.
    clearTimeout(this.openerTimer);
    // Native input can run a microtask checkpoint between capture and bubble
    // listeners. A task boundary observes the completed interaction instead.
    this.openerTimer = setTimeout(() => {
      this.openerTimer = undefined;
      const after = worldMenuContext();
      if (after && after !== before) gamepadUI.opener = { menu: after, key: code };
    }, 0);
  };
  private closeConsole() {
    // A contextual toggle leaves the world screen, while Back/Escape may only
    // dismiss its current connection, route or inspector. Reuse Done so locks,
    // placement cancellation and canvas focus follow the normal UI action.
    if (worldMenuContext() && !useMachineStore().isOpen) {
      const world = document.querySelector<HTMLElement>('[data-testid=world-build-view]');
      const done = world?.querySelector<HTMLButtonElement>('[data-gamepad-close]');
      const owner = menuRoot();
      if (
        done &&
        !world?.closest('[inert]') &&
        (owner === document.body || world?.contains(owner))
      ) {
        if (visibleControl(done)) done.click();
        return;
      }
    }
    // Use the normal dialog dismissal path, including draft capture and focus return.
    const root =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : menuRoot();
    key(root, 'Escape', 'Escape');
  }
  private hidden = () => {
    if (document.hidden) this.reset();
  };
  private reset = () => {
    this.release();
    this.previous = null;
    this.index = null;
    this.repeat = '';
    this.menuOwned = false;
    gamepadUI.opener = null;
    this.socialRelease = false;
    clearTimeout(this.openerTimer);
    this.openerTimer = undefined;
    gamepadUI.active = false;
    gamepadUI.pointer = false;
    gamepadUI.scope = null;
    useMachineControlsStore().connected = false;
    if (gamepadUI.editing) finishGamepadText(false);
  };
  private release(pointer = true) {
    if (pointer && this.heldMenu) {
      key(this.heldMenu.element, 'Space', ' ', false);
      this.heldMenu = null;
    }
    for (const owner of this.heldActions) crosshairService.endHold(owner);
    this.heldActions.clear();
    if (this.moving) {
      const player = usePlayerStore(),
        self = player.selfPlayer;
      if (self) {
        player.setForward(self.id, {
          front: false,
          back: false,
          left: false,
          right: false,
          walk: false,
          sprint: false,
          isMoving: false,
        });
        player.setJump(self.id, false);
      }
      this.moving = false;
    }
    for (const code of this.flightKeys) key(window, code, code, false);
    this.flightKeys.clear();
    if (pointer && this.drag) {
      this.point('pointercancel', this.drag, 0);
      this.drag = null;
    }
  }
  private tick = (now: number) => {
    this.frame = requestAnimationFrame(this.tick);
    let pads: readonly (Gamepad | null)[] = [];
    try {
      pads = navigator.getGamepads?.() ?? [];
    } catch {
      this.reset();
      return;
    }
    const pad =
      Array.from(pads).find(
        (p) => p?.connected && p.mapping === 'standard' && p.index === this.index
      ) ?? Array.from(pads).find((p) => p?.connected && p.mapping === 'standard');
    useMachineControlsStore().connected = !!pad;
    if (!pad || document.hidden || !document.hasFocus()) {
      this.reset();
      return;
    }
    this.sample(pad, now);
  };
  // Public sampler also permits deterministic standard-Gamepad tests without a browser device.
  sample(pad: Gamepad, now: number) {
    gamepadUI.family = /054c|dualsense|dualshock|playstation|sony/i.test(pad.id ?? '')
      ? 'playstation'
      : 'xbox';
    const raw = names.map((_, i) => !!pad.buttons[i]?.pressed);
    if (this.index !== pad.index || !this.previous) {
      this.release();
      this.suppressed = new Set(raw.flatMap((held, i) => (held ? [i] : [])));
      this.previous = raw.map(() => false);
      this.index = pad.index;
      this.last = now;
      return;
    }
    const down = raw.map((held, i) => {
      if (!this.suppressed.has(i)) return held;
      if (!held) this.suppressed.delete(i);
      return false;
    });
    const pressed = (i: number) => down[i] && !this.previous?.[i];
    if (this.heldMenu && !down[this.heldMenu.button]) {
      key(this.heldMenu.element, 'Space', ' ', false);
      this.heldMenu = null;
    }
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const axis = (i: number) => {
      const v = pad.axes[i] ?? 0;
      return Number.isFinite(v) && Math.abs(v) > 0.22
        ? (Math.sign(v) * (Math.abs(v) - 0.22)) / 0.78
        : 0;
    };
    const x = axis(0),
      y = axis(1),
      rx = axis(2),
      ry = axis(3);
    if (down.some(Boolean) || x || y || rx || ry) gamepadUI.active = true;
    if (gamepadUI.scope && !gamepadUI.scope.isConnected) gamepadUI.scope = null;
    const app = useAppStore(),
      buildings = useBuildingStore();
    if (app.isWorldLoading) {
      this.release();
      this.previous = down;
      return;
    }
    const flight = useStarshipStore().piloting;
    const machineTarget = !!useMachineGlanceStore().card;
    const mapped = (i: number) =>
      machineTarget ? useMachineControlsStore().lookup('pad', names[i]) : undefined;
    if (this.socialRelease) {
      this.release(false);
      this.previous = down;
      if (Math.hypot(x, y, rx, ry) < 0.25 && !down[0] && !down[1] && !down[11])
        this.socialRelease = false;
      return;
    }
    if (socialState.wheelOpen) {
      this.release(false);
      if (pressed(11) || pressed(1)) {
        socialState.wheelOpen = false;
        this.socialRelease = true;
      } else {
        socialState.selected = emoteSlot(x, y);
        if (pressed(0)) {
          this.socialRelease = true;
          if (socialState.selected >= 0) void performEmote(EMOTES[socialState.selected].id);
          else if (socialState.emote && !socialState.emotePending) void performEmote(null);
          else socialState.wheelOpen = false;
        }
      }
      this.previous = down;
      return;
    }
    if (
      pressed(11) &&
      sharedActive() &&
      app.currentPage === 'LevelPage' &&
      !app.cinematicActive &&
      !app.touchNavigationOpen &&
      !useMachineStore().isOpen &&
      !flight &&
      !isMovementBlocked() &&
      !gamepadUI.editing
    ) {
      this.release(false);
      socialState.wheelOpen = true;
      window.dispatchEvent(new Event('blur'));
      this.previous = down;
      return;
    }
    if (pressed(11) && !gamepadUI.editing) {
      this.release();
      gamepadUI.pointer = !gamepadUI.pointer;
      gamepadUI.x ||= innerWidth / 2;
      gamepadUI.y ||= innerHeight / 2;
    }
    const menu = gamepadMenuActive();
    if (gamepadUI.opener?.menu !== worldMenuContext()) gamepadUI.opener = null;
    if (!menu && this.menuOwned) {
      this.release();
      // A consumed menu press must be released before it can jump or use a
      // field tool. This also covers native buttons that close their menu.
      raw.forEach((held, i) => {
        if (held) this.suppressed.add(i);
        down[i] = false;
      });
    }
    this.menuOwned = menu;
    const closeButton = gamepadCloseButton();
    const selectButton = gamepadSelectButton() === 'RT' ? 7 : 0;
    if (menu) {
      this.release(false);
      if (document.pointerLockElement) document.exitPointerLock?.();
      if (pressed(9) && app.currentPage === 'LevelPage' && !gamepadUI.editing)
        app.setMenuOpen(!app.menuOpen);
      else if (pressed(8) && useInventoryStore().isOpen && !gamepadUI.editing) {
        if (!key(document.activeElement ?? window, 'Escape', 'Escape'))
          useInventoryStore().toggleInventory();
      } else if (closeButton !== undefined && pressed(closeButton)) {
        this.closeConsole();
        // A mapped B/bumper/trigger belongs to dismissal, not Back, focus
        // traversal or pointer drag in the screen that is closing.
        this.previous = down;
        return;
      } else if (
        pressed(1) ||
        (pressed(15) &&
          document.activeElement?.matches('.tool-overlay .tool-title') &&
          !!gamepadUI.scope)
      )
        this.back();
      else if (pressed(selectButton)) {
        const target = gamepadUI.pointer
          ? (document.elementFromPoint(gamepadUI.x, gamepadUI.y) as HTMLElement)
          : (document.activeElement as HTMLElement);
        if (
          gamepadUI.pointer &&
          target &&
          !target.closest(
            'button,input,select,textarea,a[href],summary,[role=button],[role=option],[role=tab],[role=combobox]'
          )
        ) {
          this.point('pointerdown', target, 1);
          this.point('pointerup', target, 0);
          target.dispatchEvent(
            new MouseEvent('click', { bubbles: true, clientX: gamepadUI.x, clientY: gamepadUI.y })
          );
        } else {
          const control = target?.closest<HTMLElement>(candidates) ?? target;
          if (control?.matches('button[data-gamepad-hold]') && key(control, 'Space', ' '))
            this.heldMenu = { element: control, button: selectButton };
          else activateMenu(control);
        }
      }
      if (gamepadUI.pointer) {
        gamepadUI.x = Math.max(1, Math.min(innerWidth - 1, gamepadUI.x + x * 650 * dt));
        gamepadUI.y = Math.max(1, Math.min(innerHeight - 1, gamepadUI.y + y * 650 * dt));
        const target = document.elementFromPoint(gamepadUI.x, gamepadUI.y);
        if (pressed(6) && target) {
          this.drag = target;
          this.point('pointerdown', target, 1);
        }
        if (this.drag && !down[6]) {
          this.point('pointerup', this.drag, 0);
          this.drag = null;
        }
        if ((x || y) && (this.drag || target))
          this.point('pointermove', this.drag ?? target!, this.drag ? 1 : 0);
        if (ry && target) {
          const wheel = new WheelEvent('wheel', {
            bubbles: true,
            cancelable: true,
            clientX: gamepadUI.x,
            clientY: gamepadUI.y,
            deltaY: ry * 900 * dt,
          });
          if (target.dispatchEvent(wheel)) {
            let scroll: Element | null = target;
            while (scroll && scroll.scrollHeight <= scroll.clientHeight)
              scroll = scroll.parentElement;
            if (scroll) scroll.scrollTop += wheel.deltaY;
          }
        }
      }
      const direction = pressed(4)
        ? 'Previous'
        : pressed(5)
          ? 'Next'
          : down[12] && (pressed(12) || this.repeat === 'Up')
            ? 'Up'
            : down[13] && (pressed(13) || this.repeat === 'Down')
              ? 'Down'
              : down[14] && (pressed(14) || this.repeat === 'Left')
                ? 'Left'
                : down[15] && (pressed(15) || this.repeat === 'Right')
                  ? 'Right'
                  : !gamepadUI.pointer && Math.abs(y) > 0.5
                    ? y < 0
                      ? 'Up'
                      : 'Down'
                    : !gamepadUI.pointer && Math.abs(x) > 0.5
                      ? x < 0
                        ? 'Left'
                        : 'Right'
                      : '';
      if (direction && (this.repeat !== direction || now >= this.repeatAt)) {
        navigateMenu(direction);
        this.repeatAt = now + (this.repeat === direction ? 130 : 350);
      }
      this.repeat = direction;
    } else {
      gamepadUI.pointer = false;
      this.repeat = '';
      if (pressed(9)) {
        app.setMenuOpen(true);
        this.release();
      } else if (pressed(8)) {
        useInventoryStore().toggleInventory();
        this.release();
      } else if (pressed(1) && !mapped(1)) this.back();
      else if (flight) {
        const desired = new Set<string>();
        if (y < 0) desired.add('KeyW');
        if (y > 0) desired.add('KeyS');
        if (x < 0) desired.add('KeyA');
        if (x > 0) desired.add('KeyD');
        if (rx < 0) desired.add('KeyQ');
        if (rx > 0) desired.add('KeyE');
        if (down[7]) desired.add('ShiftLeft');
        if (down[6]) desired.add('ControlLeft');
        for (const code of this.flightKeys) if (!desired.has(code)) key(window, code, code, false);
        for (const code of desired) if (!this.flightKeys.has(code)) key(window, code, code);
        this.flightKeys = desired;
        if (pressed(0)) key(window, 'KeyC', 'c');
        if (pressed(2)) key(window, 'KeyL', 'l');
        if (pressed(3)) key(window, 'KeyT', 't');
        if (pressed(14)) app.setMapOpen(true);
      } else {
        const player = usePlayerStore(),
          self = player.selfPlayer;
        if (self && (x || y || (down[0] && !mapped(0)) || this.moving)) {
          player.setForward(self.id, {
            front: y < -0.1,
            back: y > 0.1,
            left: x < -0.1,
            right: x > 0.1,
            walk: Math.hypot(x, y) < 0.55,
            sprint: down[10],
            isMoving: !!(x || y),
          });
          player.setJump(self.id, down[0] && !mapped(0));
          this.moving = !!(x || y || (down[0] && !mapped(0)));
        }
        if (self && (rx || ry)) player.setRotate(self.id, ry * dt * 2.5, rx * dt * 2.5);
        if (pressed(4) || pressed(5)) {
          if (buildings.isPlacing) crosshairService.interact(pressed(4) ? 'Z' : 'R');
          else if (!mapped(pressed(4) ? 4 : 5)) {
            const pack = useInventoryStore();
            pack.setActiveHotbarSlot(((pack.activeHotbarSlot + 1 + (pressed(5) ? 1 : 9)) % 10) - 1);
          }
        }
        if (pressed(12)) buildings.openConstruction();
        if (pressed(13)) useGuidanceStore().openJournal();
        if (pressed(14)) app.setMapOpen(true);
        if (pressed(15)) {
          const title = document.querySelector<HTMLElement>('.tool-overlay .tool-title');
          if (title) {
            if (title.getAttribute('aria-expanded') !== 'true') title.click();
            gamepadUI.scope = title.closest<HTMLElement>('.tool-overlay');
            title.focus({ preventScroll: true });
            this.release();
          }
        }
        // One held path for tools and contextual actions. Release on menu entry,
        // lost focus, device loss and target changes through CrosshairService.
        for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) {
          const owner = 'pad:' + i;
          if (!down[i]) {
            crosshairService.endHold(owner);
            this.heldActions.delete(owner);
            continue;
          }
          if (!pressed(i)) continue;
          const action = useMachineGlanceStore().card
            ? useMachineControlsStore().lookup('pad', names[i])
            : ({ 2: 'E', 3: 'Q', 6: 'R', 7: 'F' } as Record<number, string>)[i];
          if (action) {
            const before = worldMenuContext();
            crosshairService.beginHold(owner, action);
            this.heldActions.add(owner);
            const after = worldMenuContext();
            if (after && after !== before) gamepadUI.opener = { menu: after, pad: i };
          }
        }
      }
    }
    if (gamepadUI.opener?.menu !== worldMenuContext()) gamepadUI.opener = null;
    this.previous = down;
  }
  private point(type: string, target: Element, buttons: number) {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: GAMEPAD_POINTER_ID,
        pointerType: 'mouse',
        isPrimary: true,
        button: 0,
        buttons,
        clientX: gamepadUI.x,
        clientY: gamepadUI.y,
      })
    );
  }
  private back() {
    if (gamepadUI.editing) {
      finishGamepadText(false);
      return;
    }
    const app = useAppStore();
    if (gamepadUI.pointer) {
      this.release();
      gamepadUI.pointer = false;
      return;
    }
    if (gamepadUI.scope && menuRoot() === gamepadUI.scope) {
      const title = gamepadUI.scope.querySelector<HTMLElement>('.tool-title[aria-expanded=true]');
      title?.click();
      gamepadUI.scope = null;
      document.getElementById('canvas')?.focus({ preventScroll: true });
      return;
    }
    if (key(document.activeElement ?? window, 'Escape', 'Escape')) return;
    if (app.mapOpen) app.setMapOpen(false);
    else if (useMachineStore().isOpen) useMachineStore().closeMachine();
    else if (useInventoryStore().isOpen) useInventoryStore().toggleInventory();
    else if (useGuidanceStore().journalOpen) useGuidanceStore().closeJournal();
    else if (usePerformanceStore().panelOpen) usePerformanceStore().panelOpen = false;
    else if (app.touchNavigationOpen) app.touchNavigationOpen = false;
    else if (app.menuOpen) app.setMenuOpen(false);
    else if (useBuildingStore().isPlacing) {
      if (!useBuildingStore().isPlacementPending) useBuildingStore().cancelPlacement();
    } else if (app.currentPage === 'LevelPage') app.setMenuOpen(true);
    else if (app.currentPage !== 'MainPage') app.goToMainPage();
  }
  stop() {
    cancelAnimationFrame(this.frame);
    this.reset();
    this.started = false;
    window.removeEventListener('keydown', this.menuToggle, true);
    window.removeEventListener('blur', this.reset);
    window.removeEventListener('pointerdown', this.physicalInput, true);
    document.removeEventListener('visibilitychange', this.hidden);
  }
}
