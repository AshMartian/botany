<template>
  <MachineJobPanel
    class="excavation-panel"
    data-testid="excavation-panel"
    aria-labelledby="excavation-title"
  >
    <h3 id="excavation-title">Terr-A · 3D excavation</h3>
    <p>Shape quarries, caverns and tunnels with the auger at your aiming reticle.</p>
    <button
      type="button"
      role="switch"
      :aria-checked="tool.enabled"
      :disabled="!tool.ready"
      aria-label="3D auger mode"
      data-testid="excavation-enable"
      @click="tool.setEnabled(!tool.enabled)"
    >
      {{ tool.enabled ? '3D auger enabled · Turn off' : 'Enable 3D auger' }}
    </button>
    <label class="radius-control" for="excavation-radius">
      <span
        >Dig radius <output for="excavation-radius">{{ tool.radius.toFixed(2) }} m</output></span
      >
      <input
        id="excavation-radius"
        type="range"
        min="0.75"
        max="2.5"
        step="0.05"
        :value="tool.radius"
        :aria-valuetext="`${tool.radius.toFixed(2)} metres radius`"
        data-testid="excavation-radius"
        @input="setRadius"
      />
      <span class="range-limits" aria-hidden="true"
        ><span>0.75 m · Precise</span><span>2.50 m · Wide</span></span
      >
    </label>
    <p class="excavation-status" role="status" aria-live="polite" data-testid="excavation-status">
      {{
        tool.status ||
        (!tool.ready
          ? 'Preparing the 3D excavation tool…'
          : tool.enabled
            ? 'Auger enabled. Close this console to aim and dig.'
            : 'Auger ready. Enable it when you want to dig.')
      }}
    </p>
    <ol class="dig-instructions">
      <li>Enable the auger, then close this console to return to normal game controls.</li>
      <li>Aim the centre reticle at nearby terrain and press <kbd>F</kbd> (Interact) to dig.</li>
      <li>
        Dig an entrance, descend into it, then aim at the walls or ceiling to extend a tunnel or
        cavern.
      </li>
    </ol>
    <p>
      Excavation reaches up to 24 m below the surface. Foundation supports are protected. Living
      roots reach 3 m deep. Digging through them harms the dome. Feed it soil or water to repair
      damage.
    </p>
    <p>
      Completed terrain edits are saved and restored after travel or reload. Auger mode and radius
      are session controls; reopen this panel to check them.
    </p>
  </MachineJobPanel>
</template>
<script setup lang="ts">
import MachineJobPanel from './MachineJobPanel.vue';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
const tool = useExcavationToolStore();
const setRadius = (event: Event) =>
  tool.setRadius(Number((event.target as HTMLInputElement).value));
</script>
<style scoped>
.excavation-panel {
  min-width: 0;
}
.radius-control {
  display: grid;
  gap: 6px;
}
.radius-control > span:first-child {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}
.radius-control output {
  font-variant-numeric: tabular-nums;
}
.radius-control input[type='range'] {
  width: 100%;
  min-width: 0;
  padding-inline: 0;
  accent-color: #81d4ef;
}
.range-limits {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 0.75rem;
}
.excavation-status {
  min-height: 3em;
  color: #bce9fa;
}
.dig-instructions {
  padding-left: 1.2rem;
  margin: 0;
  line-height: 1.5;
}
.dig-instructions li + li {
  margin-top: 0.4rem;
}
kbd {
  padding: 0.05rem 0.3rem;
  border: 1px solid #6c8b9e;
  border-radius: 3px;
  font: inherit;
}
</style>
