<script setup lang="ts">
import { computed } from 'vue';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { inputBinding, type InterfaceAction } from '@/models/InputHints';
import type { Command } from '@/models/ControlBindings';
import InputBindingHint from './InputBindingHint.vue';
import { gamepadSelectButton } from '@/services/GamepadInput';
const props = withDefaults(
  defineProps<{ action?: InterfaceAction | Command; keyboard?: string }>(),
  { action: 'select' }
);
const controls = useMachineControlsStore();
const binding = computed(() =>
  inputBinding(props.action, controls.bindings, gamepadSelectButton())
);
</script>
<template><InputBindingHint :keyboard="keyboard ?? binding.key" :gamepad="binding.pad" /></template>
