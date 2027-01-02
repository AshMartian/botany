<script setup lang="ts">
import IconSelect, { type IconSelectOption } from './IconSelect.vue';
import InputBindingHint from './InputBindingHint.vue';
import { controllerLabel } from '@/models/InputHints';
import { gamepadUI } from '@/services/GamepadState';
import {
  commands,
  keys,
  padButtons,
  titles,
  useMachineControlsStore,
} from '@/stores/machineControlsStore';
const controls = useMachineControlsStore();
const devices = ['key', 'pad'] as const;
function options(device: (typeof devices)[number]): IconSelectOption[] {
  return [
    { value: '', label: 'Off', icon: 'cancel' },
    ...(device === 'key' ? keys : padButtons).map((button) => ({
      value: button,
      label: device === 'pad' ? controllerLabel(button, gamepadUI.family) : button,
      icon: 'settings' as const,
    })),
  ];
}
defineEmits<{ (event: 'back'): void }>();
</script>
<template>
  <section class="bindings">
    <h2 id="mission-menu-title">Machine controls</h2>
    <p>
      Left stick: move. Right stick: look.<span v-if="controls.bindings.pad.F">
        <InputBindingHint device="gamepad" :gamepad="controls.bindings.pad.F" /> Action / close
        console.</span
      >
    </p>
    <details>
      <summary>Controller navigation</summary>
      <p>
        Menu opens mission controls. View opens or closes your pack. A selects; B goes back. Use the
        D-pad or left stick to browse, and LB/RB to move between controls.
      </p>
      <p>
        In the field: A jumps, L3 sprints, LB/RB select tools. D-pad: up Build, down Quests, left
        Atlas, right Tool settings.
      </p>
      <p>
        R3 toggles pointer mode. Left stick moves the pointer, A clicks, LT drags, and right stick
        scrolls or zooms. Select a text field to type with the controller.
      </p>
    </details>
    <div class="row captions"><span>Action</span><span>Keyboard</span><span>Gamepad</span></div>
    <div class="row" v-for="id in commands" :key="id">
      <strong>{{ titles[id] }}</strong>
      <IconSelect
        v-for="device in devices"
        :key="device"
        :label="device === 'key' ? 'Keyboard' : 'Gamepad'"
        :aria-label="titles[id] + ' ' + (device === 'key' ? 'key' : 'gamepad')"
        :aria-description="
          device === 'pad'
            ? controllerLabel(controls.bindings.pad[id], gamepadUI.family) || 'Off'
            : controls.bindings.key[id] || 'Off'
        "
        :busy="!!controls.saving"
        group-busy
        :model-value="controls.bindings[device][id]"
        :options="options(device)"
        @change="controls.assign(device, id, String($event))"
      >
        <template #selected>
          <InputBindingHint
            v-if="controls.bindings[device][id]"
            :device="device === 'key' ? 'keyboard' : 'gamepad'"
            :keyboard="controls.bindings.key[id]"
            :gamepad="controls.bindings.pad[id]"
          />
          <span v-else>Off</span>
        </template>
      </IconSelect>
    </div>
    <p>Occupied shortcuts swap. Quick action loads, collects or enables the aimed machine.</p>
    <p role="status">
      {{ controls.connected ? 'Gamepad connected' : 'Press a controller button to connect' }} ·
      {{
        controls.saving
          ? 'Saving…'
          : controls.saved
            ? 'Saved on this device'
            : 'Not saved. Try again.'
      }}
    </p>
    <div class="buttons">
      <button :disabled="!!controls.saving" @click="controls.reset()">Restore defaults</button
      ><button @click="$emit('back')">Done</button>
    </div>
  </section>
</template>
<style scoped>
.bindings {
  color: #e1f4ff;
  font: 14px/1.45 system-ui;
}
summary {
  min-height: 44px;
  display: list-item;
  align-content: center;
  cursor: pointer;
}
h2 {
  margin: 0;
  font-size: 23px;
}
p {
  color: #b7cedb;
  margin: 12px 0;
}
.row {
  display: grid;
  grid-template-columns: 1.6fr 1fr 1fr;
  gap: 8px;
  align-items: center;
  margin: 8px 0;
}
.captions {
  color: #91dedf;
  font-size: 12px;
  margin-top: 18px;
}
.buttons {
  display: flex;
  gap: 10px;
  margin-top: 16px;
}
button {
  background: #1a3345;
  color: #f0fbff;
  border: 1px solid #537187;
  border-radius: 6px;
  padding: 6px 8px;
  min-height: 44px;
  font: inherit;
  cursor: pointer;
  min-width: 0;
}
.bindings :deep(.select-trigger) {
  min-height: 44px;
  gap: 6px;
  padding: 6px 8px;
  justify-content: space-between;
}
.bindings :deep(.select-label) {
  display: none;
}
button {
  flex: 1;
}
button:last-child {
  background: #9ce7de;
  color: #082531;
  font-weight: bold;
}
@media (max-width: 480px) {
  .bindings {
    font-size: 13px;
  }
  .row {
    grid-template-columns: 1.25fr 1fr 1fr;
  }
}
</style>
