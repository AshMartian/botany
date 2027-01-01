<script setup lang="ts">
import { computed } from 'vue';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { useMachineStore } from '@/stores/machineStore';
import { inputBinding, type InterfaceAction } from '@/models/InputHints';
import type { Command } from '@/models/ControlBindings';
import InputBindingHint from './InputBindingHint.vue';
import { gamepadUI } from '@/services/GamepadState';
const props = withDefaults(
  defineProps<{ action?: InterfaceAction | Command; keyboard?: string }>(),
  { action: 'select' }
);
const controls = useMachineControlsStore();
const machine = useMachineStore();
const binding = computed(() =>
  inputBinding(props.action, controls.bindings, machine.isOpen && !gamepadUI.editing)
);
</script>
<template><InputBindingHint :keyboard="keyboard ?? binding.key" :gamepad="binding.pad" /></template>
