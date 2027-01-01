<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { vNoticeDismiss } from './noticeDismiss';
import { useNotificationStore, type Notice } from '@/stores/notificationStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useQuestStore } from '@/stores/questStore';
import { availableUnlocks } from '@/models/ColonyUnlocks';
import WorldBuildIcon from './WorldBuildIcon.vue';

const props = defineProps<{ defer?: boolean }>();
const notices = useNotificationStore(),
  colony = useColonyStore(),
  quests = useQuestStore();
const guidance = useGuidanceStore();
guidance.watchCompletedTracking();
const icons = {
  quest: 'check',
  achievement: 'star',
  level: 'star',
  unlock: 'suit',
  info: 'info',
} as const;

function summarize(names: string[]) {
  const first = names.slice(0, 2).join(' · ');
  return names.length > 2 ? first + ' +' + (names.length - 2) : first;
}

// Establish a baseline after loading. Reopening a menu or reloading the game
// must not replay historical events. Watch live goals even in drone mode.
const completed = computed(() => quests.objectives.filter((q) => q.complete).map((q) => q.id));
watch(completed, (_, previous) => {
  const earned = quests.objectives.filter((q) => q.complete && !previous.includes(q.id));
  if (!earned.length) return;
  quests.remember();
  // Every turn-in needs a distinct destination, even in a single game tick.
  for (const q of earned) {
    notices.notify(
      q.optional ? 'achievement' : 'quest',
      q.optional ? 'Achievement earned' : 'Quest complete',
      q.title,
      q.id
    );
  }
});
function opensProgress(n: Notice) {
  return n.kind === 'level' || n.kind === 'unlock';
}
function activate(n: DisplayNotice) {
  if (n.grouped) guidance.openJournal(undefined, 'list');
  else if (n.questId) guidance.openJournal(n.questId);
  else if (opensProgress(n)) guidance.openProgress();
  dismiss(n);
}
watch(
  () => colony.level,
  (level, previous) => {
    if (level > previous) notices.notify('level', 'Level up', 'Level ' + level);
  }
);
const unlocked = computed(() =>
  availableUnlocks(
    colony.level,
    new Set(Object.values(colony.equipment).flatMap((group) => Object.values(group)))
  )
);
watch(unlocked, (current, previous) => {
  const names = [...current].filter((name) => !previous.has(name));
  if (names.length) notices.notify('unlock', 'Unlocked', summarize(names));
});

const stack = ref<HTMLElement>();
const slots = ref(3);
// Preserve each quest destination and its full reading time while building.
const expanded = ref(false);
watch(
  () => props.defer || notices.queue.length < 2,
  (reset) => {
    if (reset) expanded.value = false;
  }
);
type DisplayNotice = Notice & { members: number[]; grouped: boolean };
// Keep individual event records and journal destinations. A burst earns one
// surface, not one card per completion; opening it shows the quest journal.
const shown = computed<DisplayNotice[]>(() => {
  const first = notices.queue[0];
  if (props.defer || !slots.value || !first) return [];
  if (expanded.value && slots.value > 1)
    return notices.queue
      .slice(0, slots.value)
      .map((n) => ({ ...n, members: [n.id], grouped: false }));
  const objectives = notices.queue.filter((n) => n.kind === 'quest' || n.kind === 'achievement');
  const group = (first.kind === 'quest' || first.kind === 'achievement') && objectives.length > 1;
  return [
    {
      ...first,
      ...(group
        ? {
            title: objectives.length + ' objectives complete',
            detail: 'Review quests and achievements',
            questId: undefined,
          }
        : {}),
      members: group ? objectives.map((n) => n.id) : [first.id],
      grouped: group,
    },
  ];
});
function dismiss(n: DisplayNotice) {
  for (const id of n.members) notices.dismiss(id);
}
function extraCount(n: DisplayNotice) {
  return notices.queue.length - n.members.length;
}
const timers = new Map<number, ReturnType<typeof setTimeout>>();
onBeforeUnmount(() => {
  for (const timer of timers.values()) clearTimeout(timer);
});
watch(
  shown,
  (items) => {
    const visible = new Set(items.flatMap((item) => item.members));
    // Each original event keeps its own visible lifetime, even inside a burst.
    for (const id of visible)
      if (!timers.has(id))
        timers.set(
          id,
          setTimeout(() => notices.dismiss(id), 10000)
        );
    for (const [id, timer] of timers)
      if (!visible.has(id)) {
        clearTimeout(timer);
        timers.delete(id);
      }
  },
  { immediate: true, flush: 'post' }
);

// The toolbar uses display: contents, so measure the header that holds its controls.
const obstacles =
  '.hotbar-container:not(.inventory-mode), .world .navigation, .world .command-panel, .world .world-toolbar > header, .world .market-frame, .world .footprint > g, .flow-dock, .release-notice, .world .pin:not(.muted), .touch-navigation, .touch-hud-handle, .guidance-hud, .field .readout, .water-legend.field, .crosshair, #controller_box_move, .touch-actions, .gameplay-action-dock, .tool-overlay, .floating-reading, .command-tooltip, .xp-flare, .catalog-popover, .icon-select-popup, .building-drawer, .ship-panel';
function position() {
  const el = stack.value;
  if (!el) return;
  // Room, furniture and belt editing use the whole surface for interactive
  // handles. A free patch of ground can become a drag target at any time.
  if (
    document.querySelector(
      '.world.spatial, .world .tools-menu, .world > .surface:not([data-drone-focus]), [data-testid=site-planner]'
    )
  ) {
    slots.value = 0;
    return;
  }
  // Leave a clear path from the inspected model to its label and neighbours.
  // A toast crossing a leader takes the pointer off the map and ends the hover.
  const targets =
    '.world .flow-toggle, .world-flow .flow-card, .world-flow .leaders g, #drone-blockage, .world .pin:is(.lit,.linked), .world .leaders g:is(.lit,.linked)';
  const rects = Array.from(document.querySelectorAll(obstacles + ', ' + targets), (node) =>
    node.getBoundingClientRect()
  ).filter((r) => r.width && r.height);
  // The SVG covers the whole scene. Reserve the actual ring plus headroom
  // for the model, and the live grip and caption groups measured above.
  const ring = document.querySelector('.world .footprint > polygon')?.getBoundingClientRect();
  if (ring?.width) {
    const rise = ring.width / 2;
    rects.push(new DOMRect(ring.left, ring.top - rise, ring.width, ring.height + rise));
  }
  const w = el.offsetWidth,
    h = window.innerHeight;
  // Keep one phone notice, reserving the actual Flow controls, labels and
  // leaders above rather than blocking all usable ground below the toggle.
  const portrait = window.innerWidth <= 580 && document.querySelector('.world [data-drone-focus]');
  const limit = portrait ? 1 : 3;
  const margin = Math.max(14, parseFloat(getComputedStyle(el).paddingBottom) || 0);
  // Use the visible strip of world above a portrait journal sheet.
  const journal = document.querySelector<HTMLElement>('.quest-journal-dialog');
  const catalog = document.querySelector('.catalog-popover');
  if (journal && !catalog) {
    const room = window.innerWidth <= 700 ? journal.getBoundingClientRect().top - margin : 0;
    el.style.left = (window.innerWidth - w) / 2 + 'px';
    if (room >= 56) {
      slots.value = Math.min(1, Math.floor(room / 56));
      el.style.bottom = h - room - margin + 'px';
    } else {
      // Leave the journal footer and all of its hit targets unobstructed.
      slots.value = Math.min(1, Math.max(1, Math.floor(h / 260)));
      el.style.bottom = '0px';
    }
    return;
  }
  // Prefer the lowest open space. In a side inspector the left lane
  // generally has more room than the centre of the viewport.
  const candidates = [(window.innerWidth - w) / 2, 10].map((left) => {
    const blocks = rects.filter((r) => r.left < left + w + 6 && r.right > left - 6);
    let bottom = margin;
    for (const r of blocks.sort((a, b) => b.bottom - a.bottom)) {
      if (r.bottom > h - bottom - 54 && r.top < h - bottom) bottom = h - r.top + 8;
    }
    const top = Math.max(
      4,
      ...blocks.filter((r) => r.bottom <= h - bottom).map((r) => r.bottom + 6)
    );
    const capacity = Math.min(limit, Math.floor((h - bottom - top + 6) / 56));
    return { left, bottom, capacity };
  });
  const best = candidates.sort(
    (a, b) =>
      Math.min(limit, notices.queue.length, b.capacity) -
        Math.min(limit, notices.queue.length, a.capacity) || a.bottom - b.bottom
  )[0];
  // Wait for a free lane instead of covering the preview or a full-height inspector.
  const canDefer =
    catalog ||
    document.querySelector(
      '.world, .building-drawer, .floating-reading, .command-tooltip, .icon-select-popup, #controller_box_move, .touch-actions'
    );
  slots.value = Math.max(canDefer ? 0 : 1, best.capacity);
  el.style.left = best.left + 'px';
  el.style.bottom = Math.max(0, Math.min(h - 54, best.bottom) - margin) + 'px';
}
watch(
  () => !props.defer && notices.queue.length > 0,
  (active, _, cleanup) => {
    if (!active) return;
    // Layout-changing controls and live feedback can notify several observers
    // in one frame. Measure the unchanged obstacles once at the next paint.
    let frame: number | undefined;
    let closed = false;
    let refreshTargets = true;
    const observed = new Set<Element>();
    const schedule = () => {
      if (closed || frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        if (closed) return;
        if (refreshTargets) {
          refreshTargets = false;
          const targets = new Set<Element>(document.querySelectorAll(obstacles));
          if (stack.value) targets.add(stack.value);
          for (const node of observed)
            if (!targets.has(node)) {
              observer?.unobserve(node);
              observed.delete(node);
            }
          for (const node of targets)
            if (!observed.has(node)) {
              observed.add(node);
              observer?.observe(node);
            }
        }
        position();
      });
    };
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    const mutations = new MutationObserver(() => {
      refreshTargets = true;
      schedule();
    });
    mutations.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'data-drone-focus'],
    });
    position();
    schedule();
    // Preserve tracking of position-only SVG/inspector moves without a busy loop.
    const interval = setInterval(schedule, 180);
    window.addEventListener('resize', schedule);
    cleanup(() => {
      closed = true;
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearInterval(interval);
      observer?.disconnect();
      observed.clear();
      mutations.disconnect();
      window.removeEventListener('resize', schedule);
    });
  },
  { immediate: true, flush: 'post' }
);
</script>
<template>
  <Teleport to="body">
    <div
      ref="stack"
      class="game-notices no_focus_game"
      aria-live="polite"
      aria-relevant="additions text"
      aria-atomic="true"
      data-testid="notifications"
    >
      <article
        v-for="(n, index) in shown"
        :key="n.id"
        :class="[n.kind, { grouped: index === 0 && slots > 1 && (expanded || extraCount(n) > 0) }]"
        :data-notice="n.kind"
        v-notice-dismiss="{ activate: () => activate(n), dismiss: () => dismiss(n) }"
        @contextmenu.prevent.stop
      >
        <button
          type="button"
          data-notice-action
          class="notice-action"
          :aria-label="
            (n.grouped
              ? 'Open quest journal'
              : n.questId
                ? 'Open quest'
                : opensProgress(n)
                  ? 'Open Progress'
                  : 'Clear notice') +
            ' · ' +
            n.detail
          "
          :aria-haspopup="n.grouped || n.questId || opensProgress(n) ? 'dialog' : undefined"
        >
          <WorldBuildIcon :name="icons[n.kind]" />
          <span class="copy"
            ><strong>{{ n.title }}</strong
            ><span class="detail">{{ n.detail }}</span></span
          >
        </button>
        <button
          v-if="index === 0 && slots > 1 && (expanded || extraCount(n) > 0)"
          type="button"
          :aria-expanded="expanded"
          :aria-label="expanded ? 'Collapse notices' : 'Show queued notices'"
          @pointerdown.stop
          @mousedown.stop
          @touchstart.stop
          @click.stop="expanded = !expanded"
        >
          {{ expanded ? '−' : '+' + extraCount(n) }}
        </button>
        <button
          type="button"
          data-notice-close
          :aria-label="'Dismiss ' + n.title"
          title="Dismiss"
          @pointerdown.stop
          @mousedown.stop
          @touchstart.stop
          @click.stop="dismiss(n)"
        >
          <WorldBuildIcon name="cancel" />
        </button>
      </article>
    </div>
  </Teleport>
</template>
<style scoped>
.game-notices {
  position: fixed;
  z-index: 100000;
  pointer-events: none;
  display: grid;
  gap: 6px;
  width: min(318px, calc(100vw - 20px));
  padding-bottom: max(14px, env(safe-area-inset-bottom));
  font:
    13px/1.25 system-ui,
    sans-serif;
}
article {
  pointer-events: auto;
  touch-action: pan-y;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  overflow: hidden;
  --accent: #7ddfff;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 44px;
  gap: 5px;
  align-items: center;
  height: 50px;
  background: #0b2131f5;
  color: var(--accent);

  border: 1px solid #45748a;
  border-left: 3px solid;
  border-radius: 9px;
  box-shadow: 0 3px 10px #00152155;
  animation: expire 10s linear both;
}
article.grouped {
  grid-template-columns: minmax(0, 1fr) 44px 44px;
}
article.grouped [aria-expanded] {
  color: var(--accent);
  background: #18394c;
}
.quest {
  --accent: #88edbb;
}
.level {
  --accent: #ffd183;
}
.achievement {
  --accent: #e0b4ff;
}
strong,
span {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
strong {
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  margin-bottom: 2px;
}
.detail {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  white-space: normal;
  line-height: 15px;
  color: #edfaff;
  font-weight: 550;
}
button {
  pointer-events: auto;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 7px;
  cursor: pointer;
  background: transparent;
  color: #cde3ed;
  height: 44px;
  width: 44px;
  padding: 0;
  touch-action: manipulation;
}
.notice-action {
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 5px;
  justify-items: start;
  text-align: left;
  width: 100%;
  height: 100%;
  color: inherit;
  font: inherit;
  padding-left: 11px;
  touch-action: pan-y;
}
.notice-action .copy {
  min-width: 0;
  max-width: 100%;
}
.notice-action:is(:hover, :focus-visible) {
  background: #ffffff0e;
}
.notice-action[aria-haspopup]:is(:hover, :focus-visible) .detail {
  text-decoration: underline;
}
button[data-notice-close]:is(:hover, :focus-visible) {
  background: #295469;
  color: white;
}
@keyframes expire {
  0%,
  90% {
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  article {
    animation: none;
  }
}
</style>
