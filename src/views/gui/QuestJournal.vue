<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useGuidanceStore } from '@/stores/guidanceStore';
import ColonyProgress from './ColonyProgress.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
import QuestGuide from './QuestGuide.vue';
import { useDialogFocus } from './useDialogFocus';
const guidance = useGuidanceStore();
const expanded = ref(false);
const dialog = ref<HTMLElement | null>(null);
const guide = ref<InstanceType<typeof QuestGuide> | null>(null);
const opened = computed(() => guidance.journalOpen);
const trapFocus = useDialogFocus(opened, dialog);
let originalOpener: HTMLElement | null = null;
let focusRevision = 0;
watch(
  opened,
  (show) => {
    const revision = ++focusRevision;
    if (show) {
      expanded.value = false;
      // Capture before the HUD's v-show update can hide and blur the opener.
      const active = document.activeElement;
      originalOpener =
        active instanceof HTMLElement &&
        active !== document.body &&
        active !== document.documentElement &&
        !dialog.value?.contains(active)
          ? active
          : null;
      document.exitPointerLock?.();
      return;
    }
    const opener = originalOpener,
      closingDialog = dialog.value;
    originalOpener = null;
    if (!opener) return;
    void nextTick(() => {
      if (
        revision !== focusRevision ||
        opened.value ||
        !opener.isConnected ||
        opener.closest('[hidden], [inert]') ||
        !opener.getClientRects().length
      )
        return;
      const active = document.activeElement;
      if (
        active &&
        active !== document.body &&
        active !== document.documentElement &&
        !closingDialog?.contains(active)
      )
        return;
      const anotherDialog = Array.from(
        document.querySelectorAll<HTMLElement>('[role="dialog"]')
      ).some(
        (other) =>
          other !== closingDialog &&
          !other.closest('[hidden], [inert], [aria-hidden="true"]') &&
          other.getClientRects().length > 0
      );
      if (!anotherDialog) opener.focus({ preventScroll: true });
    });
  },
  { immediate: true, flush: 'sync' }
);
onBeforeUnmount(() => {
  focusRevision++;
  originalOpener = null;
});
// A notification can open this dialog above the drone or inventory. Own
// modal navigation before their window-level shortcut handlers see it.
function modalNavigation(event: KeyboardEvent) {
  if (!opened.value || !dialog.value) return;
  if (event.key === 'Escape') {
    event.stopImmediatePropagation();
    event.preventDefault();
    if (!guide.value?.dismissInfo()) guidance.closeJournal();
  } else if (event.key === 'Tab') {
    event.stopImmediatePropagation();
    trapFocus(event);
  }
}
onMounted(() => window.addEventListener('keydown', modalNavigation, true));
onBeforeUnmount(() => window.removeEventListener('keydown', modalNavigation, true));
watch(
  () => guidance.journalRequest,
  () => {
    if (opened.value && dialog.value && !dialog.value.contains(document.activeElement))
      dialog.value.focus({ preventScroll: true });
  },
  { flush: 'post' }
);
</script>
<template>
  <Teleport to="body">
    <div
      v-if="guidance.journalOpen"
      class="quest-journal-overlay no_focus_game"
      @pointerdown.stop
      @wheel.stop
      @click.self="guidance.closeJournal()"
    >
      <section
        ref="dialog"
        class="quest-journal-dialog"
        :class="{ expanded }"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quest-journal-title"
        tabindex="-1"
        data-testid="quest-journal"
        @keydown.stop
        @contextmenu.prevent
      >
        <header class="quest-journal-header">
          <h2 id="quest-journal-title">{{ guidance.journalPage==='progress'?'Colony progress':'Quest journal' }}</h2>
          <nav aria-label="Journal pages">
            <button type="button" :aria-pressed="guidance.journalPage==='quests'" @click="guidance.journalPage='quests'"><WorldBuildIcon name="supply"/>Quests</button>
            <button type="button" :aria-pressed="guidance.journalPage==='progress'" @click="guidance.journalPage='progress'"><WorldBuildIcon name="star"/>Progress</button>
          </nav>
          <div class="journal-header-actions">
          <button class="expand-journal" type="button" :aria-expanded="expanded" :aria-label="expanded ? 'Reduce quest journal height' : 'Expand quest journal'" @click="expanded = !expanded"><WorldBuildIcon :name="expanded?'zoomOut':'zoomIn'"/></button>
          <button type="button" aria-label="Close quest journal" @click="guidance.closeJournal()">
            <WorldBuildIcon name="cancel"/>
          </button>
          </div>
        </header>
        <ColonyProgress :key="'progress-' + guidance.journalRequest" v-if="guidance.journalPage==='progress'" />
        <QuestGuide v-else ref="guide" :key="guidance.journalRequest" />
      </section>
    </div>
  </Teleport>
</template>
<style scoped>
.quest-journal-overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: grid;
  place-items: center;
  padding: 18px;
  background: #030b1440;

  color: #e2f2f8;
  text-transform: none;
  letter-spacing: normal;
  font-weight: 400;
}
.quest-journal-dialog {
  box-sizing: border-box;
  width: min(1080px, 100%);
  height: min(850px, calc(100dvh - 36px));
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #557c8e;
  border-radius: 12px;
  background: #102533db;
  backdrop-filter: blur(8px) saturate(110%);
  -webkit-backdrop-filter: blur(8px) saturate(110%);
  box-shadow: 0 20px 90px #0009;
  font:
    14px/1.5 system-ui,
    sans-serif;
}
.quest-journal-header {
  display: flex;
  justify-content: space-between;
  gap: 18px;
  align-items: center;
  padding: 19px 23px;
  border-bottom: 1px solid #355365;
  flex: none;
}
.quest-journal-header p {
  margin: 0 0 4px;
  color: #97bdcd;
  font-size: 9px;
  letter-spacing: 0.13em;
}
.quest-journal-header h2 {
  margin: 0;
  font-size: 25px;
  letter-spacing: -0.025em;
  color: #eaf6fb;
  font-weight: 550;
}
.quest-journal-header button {
  min-height: 44px;
  min-width: 44px;
  display: flex;
  align-items: center;
  gap: 14px;
  border: 1px solid #517789;
  border-radius: 6px;
  background: #193d4f;
  color: #e5f4fa;
  padding: 8px 13px;
  cursor: pointer;
  font:
    12px system-ui,
    sans-serif;
}
.quest-journal-header button > span:last-child {
  font-size: 25px;
  line-height: 1;
}
.quest-journal-header button:focus-visible {
  outline: 2px solid #9fe4f3;
  outline-offset: 3px;
}
.quest-journal-header button:hover {
  background: #28556b;
}
.quest-journal-dialog :deep(.quest-guide) {
  flex: 1;
  min-height: 0;
}
@media (max-width: 700px) {
  .quest-journal-overlay {
    padding: 8px;
  }
  .quest-journal-dialog {
    height: calc(100dvh - 16px);
    border-radius: 8px;
  }
  .quest-journal-header {
    padding: 13px 15px;
    gap: 9px;
  }
  .quest-journal-header h2 {
    font-size: 22px;
  }
  .quest-journal-header p {
    font-size: 8px;
  }
  .quest-journal-header button {
    padding: 8px 11px;
    gap: 8px;
  }
}
@media (max-height: 460px) {
  .quest-journal-overlay {
    padding: 6px;
  }
  .quest-journal-dialog {
    height: calc(100dvh - 12px);
  }
  .quest-journal-header {
    padding-block: 8px;
  }
  .quest-journal-header p {
    display: none;
  }
  .quest-journal-header h2 {
    font-size: 20px;
  }
}

.journal-header-actions { display:flex; align-items:center; gap:6px; }
.expand-journal { display:none !important; }
@media (max-width:700px), (max-height:460px) and (pointer:coarse) {
  .quest-journal-overlay { align-items:end; padding:0; }
  .quest-journal-dialog { width:100%; height:min(92dvh, max(540px, 78dvh)); max-height:calc(100dvh - 8px); border-radius:16px 16px 0 0; border-bottom:0; }
  .quest-journal-dialog:not(.expanded) {max-height:calc(100dvh - 76px - env(safe-area-inset-bottom))}
  .quest-journal-dialog.expanded { height:calc(100dvh - 8px); }
  .quest-journal-header { min-height:44px; padding:0 10px; gap:6px; }
  .quest-journal-header p { display:none; }
  .quest-journal-header h2 { font-size:17px; }
  .quest-journal-header button { height:44px; padding:5px 9px; gap:7px; }
  .quest-journal-header button > span:first-child { display:none; }
  .expand-journal { display:flex !important; font-size:11px; }
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .quest-journal-dialog { background:#102533f2; }
}
#quest-journal-title{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
.quest-journal-header {padding:7px 14px;gap:4px;background:#0a2131}
.quest-journal-header nav{display:flex;gap:4px}
.quest-journal-header button{background:transparent;border-color:transparent;min-width:44px;min-height:44px;font-size:14px}
.quest-journal-header button[aria-pressed=true]{color:#96ecff;background:#163e51;border-color:#4a8ca2}
@media(max-width:500px),(max-height:460px){.quest-journal-header{padding:4px}.quest-journal-header button{font-size:12px;padding:4px;gap:4px}.journal-header-actions{gap:1px}}

/* The journal is teleported next to the game notice stack. Leave the
   bottom edge of the dialog clear as each visible card appears or expires. */
@media (min-width:701px) {
  :global(body:has(.game-notices article) .quest-journal-dialog) {
    --reserve: 56px;
    margin-bottom: var(--reserve);
    max-height: calc(100dvh - 36px - var(--reserve) - env(safe-area-inset-bottom));
  }
  :global(body:has(.game-notices article:nth-child(2)) .quest-journal-dialog) {--reserve:112px}
  :global(body:has(.game-notices article:nth-child(3)) .quest-journal-dialog) {--reserve:168px}
}
@media (orientation: landscape) and (max-height:460px) and (pointer:coarse) {
  .quest-journal-dialog,
  .quest-journal-dialog:not(.expanded) {
    height: 100dvh;
    max-height: 100dvh;
    border-radius: 0;
  }
  .expand-journal { display: none !important; }
}
</style>
