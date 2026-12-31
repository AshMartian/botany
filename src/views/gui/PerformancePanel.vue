<template>
  <section
    v-if="store.panelOpen"
    class="perf-overlay no_focus_game"
    role="dialog"
    aria-modal="true"
    aria-labelledby="perf-title"
    @keydown.stop
    @pointerdown.stop
  >
    <div class="perf-card">
      <header>
        <div>
          <small>MISSION DIAGNOSTICS · LOCAL CAPTURE</small>
          <h1 id="perf-title">Performance</h1>
        </div>
        <button
          @click="store.panelOpen = false"
          ref="closeButton"
          aria-label="Close performance panel"
        >
          Close
        </button>
      </header>
      <div class="quality">
        <label for="performance-quality">Rendering quality</label>
        <select id="performance-quality" :value="store.mode" @change="changeQuality">
          <option value="auto">Auto ({{ store.quality }})</option>
          <option value="low">Low</option>
          <option value="balanced">Balanced</option>
          <option value="high">High</option>
        </select>
        <span class="save-status" role="status">{{
          store.saving ? 'Saving…' : store.storageMessage
        }}</span>
      </div>
      <label v-if="store.quality === 'high'" class="quality">
        <input
          type="checkbox"
          :checked="store.supersample"
          @change="store.setSupersample(($event.target as HTMLInputElement).checked)"
        />
        Supersampling · up to 1.5× per axis
      </label>
      <p v-if="store.quality === 'high'">
        Sharper surface details and smoother railings. Uses more GPU memory and can lower frame
        rate.
      </p>
      <p>Low reduces range and effects. Changing quality restarts capture.</p>
      <div class="actions">
        <button @click="toggle">{{ store.recording ? 'Stop capture' : 'Start capture' }}</button
        ><button @click="download" :disabled="!snapshot.summary.samples">Download report</button>
      </div>
      <p role="status">
        {{
          store.recording
            ? 'Recording — close this panel and play for 20–30 seconds.'
            : snapshot.summary.samples
              ? 'Capture stopped. Report stays available until your next capture.'
              : 'Start a capture, then walk, build and open the atlas.'
        }}
      </p>
      <div class="metrics">
        <div>
          <small>VIEW / QUALITY</small><strong>{{ snapshot.scope }} / {{ store.quality }}</strong>
        </div>
        <div>
          <small>FPS · {{ snapshot.summary.samples }} FRAMES</small
          ><strong>{{ number(snapshot.summary.fps) }}</strong>
        </div>
        <div>
          <small>FRAME p50 / p95 / p99</small
          ><strong
            >{{ ms(snapshot.summary.p50Ms) }} / {{ ms(snapshot.summary.p95Ms) }} /
            {{ ms(snapshot.summary.p99Ms) }}</strong
          >
        </div>
        <div>
          <small>MISSED 30 FPS / OVER 50 / 100 ms</small
          ><strong
            >{{ snapshot.summary.over33Ms }} / {{ snapshot.summary.over50Ms }} /
            {{ snapshot.summary.over100Ms }}</strong
          >
        </div>
        <div>
          <small>CPU FRAME / DRAW SUBMISSION</small
          ><strong>{{ ms(snapshot.scene?.cpuMs) }} / {{ ms(snapshot.scene?.renderMs) }}</strong>
        </div>
        <div>
          <small>GPU · WHEN SUPPORTED</small><strong>{{ ms(snapshot.scene?.gpuMs) }}</strong>
        </div>
        <div>
          <small>ANIMATION / ACTIVE MESH EVALUATION</small
          ><strong
            >{{ ms(snapshot.scene?.animationMs) }} / {{ ms(snapshot.scene?.activeMeshMs) }}</strong
          >
        </div>
        <div>
          <small>DRAW CALLS / ACTIVE MESHES</small
          ><strong
            >{{ snapshot.scene?.drawCalls ?? '—' }} /
            {{ snapshot.scene?.activeMeshes ?? '—' }}</strong
          >
        </div>
        <div>
          <small>ACTIVE TRIANGLES / LOADED CHUNKS</small
          ><strong
            >{{ snapshot.scene?.activeTriangles?.toLocaleString() ?? '—' }} /
            {{ snapshot.chunks }}</strong
          >
        </div>
        <div>
          <small>RENDER BUFFER / SCALE</small
          ><strong
            >{{ snapshot.scene?.renderWidth ?? '—' }} × {{ snapshot.scene?.renderHeight ?? '—' }} /
            {{ snapshot.scene?.renderScale ?? '—' }}</strong
          >
        </div>
      </div>
      <p>
        30 FPS budget: 33.3 ms · 60 FPS: 16.7 ms. Frame intervals include browser scheduling; budget
        misses allow 0.5 ms of timer rounding. CPU times measure submission; unavailable GPU metrics
        show —.
      </p>
      <details>
        <summary>Subsystem timings and report</summary>
        <table>
          <thead>
            <tr>
              <th>System</th>
              <th>Average</th>
              <th>Maximum</th>
              <th>Calls</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(zone, name) in snapshot.zones" :key="name">
              <td>{{ name }}</td>
              <td>{{ ms(zone.averageMs) }}</td>
              <td>{{ ms(zone.maxMs) }}</td>
              <td>{{ zone.calls }}</td>
            </tr>
          </tbody>
        </table>
        <p>
          Long tasks:
          {{
            snapshot.longTasks.supported
              ? `${snapshot.longTasks.count}, maximum ${ms(snapshot.longTasks.maxMs)}`
              : 'unavailable in this browser'
          }}. Latest 600 visible gameplay frames; loading and hidden tabs excluded. Reports include
          separate view summaries.
        </p>
        <button @click="reportText = JSON.stringify(performanceService.report(), null, 2)">
          Show report text</button
        ><textarea
          v-if="reportText"
          readonly
          :value="reportText"
          aria-label="Performance report JSON"
        />
      </details>
      <p class="privacy">
        Report stays on this device until you share it. No save contents or player coordinates;
        includes browser, viewport and hardware concurrency.
      </p>
    </div>
  </section>
</template>
<script setup lang="ts">
import { onMounted, onBeforeUnmount, nextTick, watch, ref, shallowRef } from 'vue';
import { usePerformanceStore } from '@/stores/performanceStore';
import performanceService from '@/services/PerformanceService';
import { isQualityMode } from '@/models/performance/QualityProfiles';
const store = usePerformanceStore();
const snapshot = shallowRef(performanceService.snapshot());
const reportText = ref('');
const closeButton = ref<HTMLButtonElement | null>(null);
let previousFocus: HTMLElement | null = null;
watch(
  () => store.panelOpen,
  async (open) => {
    if (open) {
      previousFocus = document.activeElement as HTMLElement | null;
      await nextTick();
      closeButton.value?.focus();
      update();
    } else if (previousFocus?.isConnected) previousFocus.focus();
  }
);
let timer: ReturnType<typeof setInterval>;
function update() {
  if (store.panelOpen) snapshot.value = performanceService.snapshot(true);
}
function number(value: number | null | undefined) {
  return value == null ? '—' : value.toFixed(1);
}
function ms(value: number | null | undefined) {
  return value == null ? '—' : `${value.toFixed(1)} ms`;
}
function changeQuality(event: Event) {
  const mode = (event.target as HTMLSelectElement).value;
  if (isQualityMode(mode)) store.setMode(mode);
  reportText.value = '';
  update();
}
function toggle() {
  if (store.recording) performanceService.stop();
  else performanceService.start();
  reportText.value = '';
  update();
}
function download() {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(performanceService.report(), null, 2)], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `terraform-performance-${Date.now()}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function key(event: KeyboardEvent) {
  if ((event.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable]')) return;
  if (event.code === 'F8' && !event.repeat) {
    event.preventDefault();
    store.panelOpen = !store.panelOpen;
  }
  if (event.code === 'Escape' && store.panelOpen) {
    event.preventDefault();
    event.stopImmediatePropagation();
    store.panelOpen = false;
  }
}
onMounted(() => {
  timer = setInterval(update, 1000);
  window.addEventListener('keydown', key, true);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  window.removeEventListener('keydown', key, true);
  store.panelOpen = false;
});
</script>
<style scoped>
.perf-overlay {
  position: fixed;
  inset: 0;
  z-index: 650;
  background: #020b16bb;
  display: grid;
  place-items: center;
  padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right))
    max(12px, env(safe-area-inset-bottom)) max(12px, env(safe-area-inset-left));
  color: #def1f7;
  text-transform: none;
  letter-spacing: normal;
  font:
    14px/1.5 Arial,
    sans-serif;
}
.perf-card {
  width: min(760px, 100%);
  max-height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 20px;
  background: #102130;
  border: 1px solid #64899b;
  border-radius: 8px;
  box-sizing: border-box;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
h1 {
  margin: 4px 0 16px;
  font-size: 26px;
}
small {
  font: 10px monospace;
  color: #9bbdca;
}
p {
  color: #b8cdd6;
  font-size: 12px;
}
button,
select {
  min-height: 44px;
  padding: 8px 12px;
  background: #203d50;
  color: #e4f6ff;
  border: 1px solid #7195a6;
  border-radius: 4px;
  cursor: pointer;
  font: inherit;
  touch-action: manipulation;
}
button:disabled {
  opacity: 0.5;
}
button:focus-visible,
select:focus-visible {
  outline: 2px solid #9ae8ff;
}
.save-status {
  flex: 1 0 13em;
  min-height: 2.6em;
  display: flex;
  align-items: center;
  font-size: 12px;
}
.quality,
.actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.metrics div {
  background: #071925;
  padding: 10px;
}
strong {
  display: block;
  font: 13px/1.8 monospace;
  overflow-wrap: anywhere;
}
td,
th {
  padding: 6px;
  text-align: left;
  font-size: 11px;
}
table {
  width: 100%;
}
summary {
  min-height: 44px;
  cursor: pointer;
}
textarea {
  display: block;
  width: 100%;
  height: 180px;
  box-sizing: border-box;
  margin-top: 10px;
}
.privacy {
  margin-bottom: 0;
}
@media (max-width: 540px) {
  .perf-card {
    padding: 12px;
  }
  .metrics {
    grid-template-columns: 1fr;
  }
}
</style>
