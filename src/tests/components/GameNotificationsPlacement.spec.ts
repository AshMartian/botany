import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import GameNotifications from '@/views/gui/GameNotifications.vue';
import { useNotificationStore } from '@/stores/notificationStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  };
}
function obstacle(className: string, bounds: DOMRect) {
  const node = document.createElement('div');
  node.className = className;
  node.dataset.fixtureObstacle = 'true';
  node.getBoundingClientRect = () => bounds;
  document.body.append(node);
  return node;
}
beforeEach(() => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 844);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.classList.contains('game-notices') ? Math.min(318, innerWidth - 20) : 0;
  });
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
    const style = computedStyle(element);
    if (element.classList.contains('game-notices')) style.paddingBottom = '14px';
    return style;
  });
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-fixture-obstacle]').forEach((node) => node.remove());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mountNotice() {
  const notices = useNotificationStore();
  notices.notify('quest', 'Quest complete', 'Prepare the ore pipeline', 'ore-survey');
  const view = render(GameNotifications);
  await nextTick();
  await nextTick();
  await vi.advanceTimersByTimeAsync(180);
  return { view, notices };
}
function articleBounds(view: ReturnType<typeof render>) {
  const stack = view.getByTestId('notifications'),
    count = stack.querySelectorAll('article').length;
  // Real CSS: 50px articles, 6px gaps, and this fixture's 14px safe-area padding.
  return rect(
    parseFloat(stack.style.left),
    innerHeight - parseFloat(stack.style.bottom) - 14 - (count * 50 + Math.max(0, count - 1) * 6),
    stack.offsetWidth,
    50
  );
}
function overlaps(a: DOMRect, b: DOMRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
it.each(['catalog-popover', 'icon-select-popup', 'xp-flare', 'ship-panel'])(
  'keeps a phone quest toast outside %s and preserves its journal action',
  async (surface) => {
    const popup = rect(8, 570, 374, 260);
    obstacle(surface, popup);
    const { view, notices } = await mountNotice();
    expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
    const bounds = articleBounds(view);
    expect(overlaps(bounds, popup)).toBe(false);
    expect(bounds.top).toBeGreaterThanOrEqual(0);
    expect(bounds.bottom).toBeLessThanOrEqual(innerHeight);
    const journal = vi.spyOn(useGuidanceStore(), 'openJournal');
    await fireEvent.click(view.getByRole('button', { name: /Open quest/ }));
    expect(journal).toHaveBeenCalledWith('ore-survey');
    expect(notices.queue).toHaveLength(0);
  }
);
it('defers a no-room compact popup without losing the queued quest or its visible lifetime', async () => {
  vi.stubGlobal('innerWidth', 320);
  vi.stubGlobal('innerHeight', 640);
  const popup = obstacle('catalog-popover', rect(8, 8, 304, 624));
  const { view, notices } = await mountNotice();
  expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
  await vi.advanceTimersByTimeAsync(20000);
  expect(notices.queue).toHaveLength(1);
  expect(notices.queue[0].questId).toBe('ore-survey');
  popup.remove();
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersToNextFrame();
  await nextTick();
  expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
  await vi.advanceTimersByTimeAsync(9999);
  expect(notices.queue).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(notices.queue).toHaveLength(0);
});
it.each(['floating-reading', 'command-tooltip'])(
  'defers a no-room %s without losing the queued quest or its visible lifetime',
  async (kind) => {
    vi.stubGlobal('innerWidth', 320);
    vi.stubGlobal('innerHeight', 640);
    const popup = obstacle(kind, rect(8, 8, 304, 624));
    const { view, notices } = await mountNotice();
    expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
    await vi.advanceTimersByTimeAsync(20000);
    expect(notices.queue).toHaveLength(1);
    expect(notices.queue[0].questId).toBe('ore-survey');
    popup.remove();
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersToNextFrame();
    await nextTick();
    expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
    await vi.advanceTimersByTimeAsync(9999);
    expect(notices.queue).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(notices.queue).toHaveLength(0);
  }
);
it('keeps both portrait toolbar rows usable and restores the quest beside a wider market', async () => {
  const world = obstacle('world marketplace', rect(0, 0, 390, 844));
  // The toolbar wrapper uses display: contents. Only its header has a box.
  const toolbar = document.createElement('div');
  toolbar.className = 'world-toolbar';
  const header = document.createElement('header');
  header.getBoundingClientRect = () => rect(5, 5, 380, 100);
  toolbar.append(header);
  const market = obstacle('market-frame', rect(5, 112, 380, 726));
  world.append(toolbar, market);
  const { view, notices } = await mountNotice();
  expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
  await vi.advanceTimersByTimeAsync(12000);
  expect(notices.queue).toHaveLength(1);

  vi.stubGlobal('innerWidth', 1280);
  market.getBoundingClientRect = () => rect(740, 95, 525, 734);
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersToNextFrame();
  await nextTick();
  expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
  expect(overlaps(articleBounds(view), market.getBoundingClientRect())).toBe(false);
  expect(overlaps(articleBounds(view), header.getBoundingClientRect())).toBe(false);
});
it('keeps a notice off the projected preview, its handle and a full-height inspector', async () => {
  const world = obstacle('world constructing', rect(0, 0, 390, 844));
  const toolbar = document.createElement('div');
  toolbar.className = 'world-toolbar';
  const header = document.createElement('header');
  header.getBoundingClientRect = () => rect(5, 5, 380, 100);
  toolbar.append(header);
  const panel = obstacle('command-panel', rect(5, 398, 380, 446));
  const footprint = obstacle('footprint', rect(0, 0, 390, 844));
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  ring.getBoundingClientRect = () => rect(112, 260, 156, 70);
  const handle = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  handle.getBoundingClientRect = () => rect(236, 315, 46, 46);
  footprint.append(ring, handle);
  world.append(toolbar, panel, footprint);
  const { view, notices } = await mountNotice();
  if (view.queryByRole('button', { name: /Open quest/ })) {
    expect(overlaps(articleBounds(view), handle.getBoundingClientRect())).toBe(false);
    expect(overlaps(articleBounds(view), ring.getBoundingClientRect())).toBe(false);
  }
  footprint.remove();
  world.className = 'world has-inspector';
  panel.getBoundingClientRect = () => rect(5, 112, 380, 726);
  await vi.advanceTimersByTimeAsync(12000);
  expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
  expect(notices.queue).toHaveLength(1);
  world.className = 'world spatial';
  panel.remove();
  await vi.advanceTimersByTimeAsync(12000);
  expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
  expect(notices.queue).toHaveLength(1);
  world.remove();
  await vi.advanceTimersByTimeAsync(180);
  expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
});

it('keeps a visible quest when the player enters the cab and returns to a crowded HUD', async () => {
  const { view, notices } = await mountNotice();
  await vi.advanceTimersByTimeAsync(4000);
  await view.rerender({ defer: true });
  expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
  await vi.advanceTimersByTimeAsync(20000);
  expect(notices.queue).toHaveLength(1);

  const popup = obstacle('catalog-popover', rect(8, 8, 374, 828));
  await view.rerender({ defer: false });
  await vi.advanceTimersByTimeAsync(20000);
  expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
  expect(notices.queue).toHaveLength(1);

  popup.remove();
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersToNextFrame();
  await nextTick();
  expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
  await vi.advanceTimersByTimeAsync(9999);
  expect(notices.queue).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(notices.queue).toHaveLength(0);
});
it('uses a free desktop lane beside the popup and preserves explicit dismissal', async () => {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 820);
  const popup = rect(440, 8, 400, 804);
  obstacle('catalog-popover', popup);
  const { view, notices } = await mountNotice();
  expect(overlaps(articleBounds(view), popup)).toBe(false);
  expect(parseFloat(view.getByTestId('notifications').style.left)).toBe(10);
  await fireEvent.click(view.getByRole('button', { name: 'Dismiss Quest complete' }));
  expect(notices.queue).toHaveLength(0);
});
it('retains ordinary journal positioning and expiry with no catalog popup', async () => {
  obstacle('quest-journal-dialog', rect(0, 140, 390, 704));
  const { view, notices } = await mountNotice();
  expect(articleBounds(view).bottom).toBeLessThan(140);
  expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
  await vi.advanceTimersByTimeAsync(10000);
  expect(notices.queue).toHaveLength(0);
});

it('holds a queued quest clear of Site Plan checkout until the player leaves', async () => {
  const plan = obstacle('planner', rect(8, 100, 374, 728));
  plan.dataset.testid = 'site-planner';
  const { view, notices } = await mountNotice();
  expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
  await vi.advanceTimersByTimeAsync(12000);
  expect(notices.queue[0].questId).toBe('ore-survey');
  plan.remove();
  await vi.advanceTimersByTimeAsync(180);
  expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
});

it('defers notices behind a full-height building drawer and shows them after it closes', async () => {
  const drawer = obstacle('building-drawer', rect(8, 8, 374, 828));
  const { view, notices } = await mountNotice();
  expect(view.queryByRole('button', { name: /Open quest/ })).toBeNull();
  await vi.advanceTimersByTimeAsync(12000);
  expect(notices.queue).toHaveLength(1);
  drawer.remove();
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersToNextFrame();
  await nextTick();
  expect(view.getByRole('button', { name: /Open quest/ })).toBeVisible();
});

it('consolidates a completion burst into one journal action without losing individual destinations', async () => {
  const notices = useNotificationStore();
  notices.notify('quest', 'Quest complete', 'Survey ore', 'ore-survey');
  notices.notify('quest', 'Quest complete', 'Build storage', 'storage');
  notices.notify('achievement', 'Achievement earned', 'Explore the basin', 'basin');
  const view = render(GameNotifications);
  await nextTick();
  expect(view.getByTestId('notifications').querySelectorAll('article')).toHaveLength(1);
  expect(view.getByText('3 objectives complete')).toBeVisible();
  expect(view.queryByRole('button', { name: 'Show queued notices' })).toBeNull();
  expect(notices.queue.map((n) => n.questId)).toEqual(['ore-survey', 'storage', 'basin']);
  const journal = vi.spyOn(useGuidanceStore(), 'openJournal');
  await fireEvent.click(view.getByRole('button', { name: /Open quest journal/ }));
  expect(journal).toHaveBeenCalledWith(undefined, 'list');
  expect(notices.queue).toHaveLength(0);
});

it('dismisses the visible completion group while retaining a different pending update', async () => {
  const notices = useNotificationStore();
  notices.notify('quest', 'Quest complete', 'Survey ore', 'ore-survey');
  notices.notify('quest', 'Quest complete', 'Build storage', 'storage');
  notices.notify('level', 'Level up', 'Level 2');
  const view = render(GameNotifications);
  await nextTick();
  await fireEvent.click(view.getByRole('button', { name: 'Dismiss 2 objectives complete' }));
  expect(notices.queue.map((n) => n.kind)).toEqual(['level']);
  expect(view.getByText('Level 2')).toBeVisible();
});

it('preserves each completion lifetime when a new objective joins the visible group', async () => {
  const { view, notices } = await mountNotice();
  await vi.advanceTimersByTimeAsync(4000);
  notices.notify('quest', 'Quest complete', 'Build storage', 'storage');
  await nextTick();
  expect(view.getByText('2 objectives complete')).toBeVisible();
  await vi.advanceTimersByTimeAsync(6000);
  expect(notices.queue.map((n) => n.questId)).toEqual(['storage']);
  await vi.advanceTimersByTimeAsync(3999);
  expect(notices.queue).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(notices.queue).toHaveLength(0);
});

it('keeps live drone connections clickable and releases their space when they fade', async () => {
  const world = obstacle('world', rect(0, 0, 390, 844));
  const area = rect(48, 784, 116, 44);
  const label = obstacle('pin linked', area);
  world.append(label);
  const { view } = await mountNotice();
  expect(overlaps(articleBounds(view), area)).toBe(false);
  label.className = 'pin muted';
  await vi.advanceTimersByTimeAsync(180);
  expect(overlaps(articleBounds(view), area)).toBe(true);
});

it('leaves room for a blocked flow card, its leader and the hover explanation', async () => {
  const flow = obstacle('world-flow', rect(0, 0, 390, 844));
  const card = rect(32, 784, 136, 50);
  const leader = rect(58, 720, 4, 64);
  const warning = rect(20, 644, 240, 70);
  const group = obstacle('leaders', leader);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  svg.getBoundingClientRect = () => leader;
  group.append(svg);
  const tip = obstacle('warning', warning);
  tip.id = 'drone-blockage';
  flow.append(group, obstacle('flow-card', card), tip);
  const { view } = await mountNotice();
  for (const area of [card, leader, warning])
    expect(overlaps(articleBounds(view), area)).toBe(false);
  flow.remove();
  await vi.advanceTimersByTimeAsync(180);
  expect(overlaps(articleBounds(view), card)).toBe(true);
});

it('holds rewards through placement and releases them when returning to Manage', async () => {
  const world = obstacle('world', rect(0, 0, 390, 844));
  const surface = obstacle('surface', rect(0, 0, 390, 844));
  world.append(surface);
  const { view, notices } = await mountNotice();
  await vi.advanceTimersByTimeAsync(12000);
  expect(view.queryByRole('article')).toBeNull();
  expect(notices.queue).toHaveLength(1);
  surface.dataset.droneFocus = '';
  await vi.advanceTimersByTimeAsync(180);
  expect(view.getByRole('article')).toBeVisible();
  delete surface.dataset.droneFocus;
  await vi.advanceTimersByTimeAsync(12000);
  expect(view.queryByRole('article')).toBeNull();
  expect(notices.queue).toHaveLength(1);
});

it.each([68, 784])(
  'queues phone notices with Flow at %s without covering the control',
  async (top) => {
    const world = obstacle('world', rect(0, 0, 390, 844));
    const area = rect(6, top, 152, 44);
    const surface = obstacle('surface', rect(0, 0, 390, 844));
    surface.dataset.droneFocus = '';
    world.append(surface, obstacle('flow-toggle', area));
    const { view, notices } = await mountNotice();
    await vi.advanceTimersByTimeAsync(4000);
    notices.notify('quest', 'Quest complete', 'Connect the pump', 'water');
    await vi.advanceTimersByTimeAsync(180);
    expect(notices.queue).toHaveLength(2);
    expect(view.getAllByRole('article')).toHaveLength(1);
    expect(overlaps(articleBounds(view), area)).toBe(false);
    await vi.advanceTimersByTimeAsync(6000);
    expect(notices.queue.map((n) => n.questId)).toEqual(['water']);
    expect(view.getByText('Connect the pump')).toBeVisible();
  }
);

it('collects successive rewards under one count and replays each after construction', async () => {
  const { view, notices } = await mountNotice();
  notices.notify('quest', 'Quest complete', 'Deploy Terr-B', 'replicator');
  notices.notify('info', 'Delivery', 'Iron arrived');
  await nextTick();
  expect(view.getAllByRole('article')).toHaveLength(1);
  const more = view.getByRole('button', { name: 'Show queued notices' });
  expect(more).toHaveTextContent('+1');
  await fireEvent.click(more);
  expect(view.getAllByRole('article')).toHaveLength(3);
  await fireEvent.click(view.getByRole('button', { name: 'Collapse notices' }));
  expect(view.getAllByRole('article')).toHaveLength(1);
  expect(view.getByRole('button', { name: 'Show queued notices' })).toHaveTextContent('+1');
  await fireEvent.click(view.getByRole('button', { name: 'Show queued notices' }));
  await view.rerender({ defer: true });
  await vi.advanceTimersByTimeAsync(12000);
  expect(view.queryAllByRole('article')).toHaveLength(0);
  expect(notices.queue).toHaveLength(3);
  await view.rerender({ defer: false });
  await nextTick();
  expect(view.getAllByRole('article')).toHaveLength(1);
  await fireEvent.click(view.getByRole('button', { name: 'Dismiss 2 objectives complete' }));
  expect(view.getByText('Iron arrived')).toBeVisible();
  expect(notices.queue).toHaveLength(1);
});

it('retains a notice during spatial work and gives it a full lifetime on returning to Manage', async () => {
  const world = obstacle('world', rect(0, 0, 390, 844));
  const surface = obstacle('surface', rect(0, 0, 390, 844));
  world.append(surface);
  const { view, notices } = await mountNotice();
  expect(view.queryAllByRole('article')).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(12000);
  expect(notices.queue).toHaveLength(1);
  surface.dataset.droneFocus = '';
  await vi.advanceTimersByTimeAsync(180);
  expect(view.getAllByRole('article')).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(10000);
  expect(notices.queue).toHaveLength(0);
});

it('coalesces ResizeObserver and window resize bursts into one paint without losing safe placement', async () => {
  const callbacks: (() => void)[] = [];
  class FakeResizeObserver {
    constructor(callback: () => void) {
      callbacks.push(callback);
    }
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  const node = obstacle('gameplay-action-dock', rect(36, 660, 318, 100));
  const measure = vi.fn(() => rect(36, 660, 318, 100));
  node.getBoundingClientRect = measure;
  const { view } = await mountNotice();
  await vi.advanceTimersByTimeAsync(32);
  measure.mockClear();
  for (let i = 0; i < 30; i++) {
    callbacks.forEach((callback) => callback());
    window.dispatchEvent(new Event('resize'));
  }
  expect(measure).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(32);
  expect(measure.mock.calls.length).toBeGreaterThan(0);
  expect(measure.mock.calls.length).toBeLessThanOrEqual(2);
  expect(overlaps(articleBounds(view), node.getBoundingClientRect())).toBe(false);
  view.unmount();
  measure.mockClear();
  callbacks.forEach((callback) => callback());
  await vi.advanceTimersByTimeAsync(250);
  expect(measure).not.toHaveBeenCalled();
});
