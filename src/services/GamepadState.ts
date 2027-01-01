import { reactive } from 'vue';
/** Shared input ownership: keyboard/touch/world controls honor controller UI. */
export const gamepadUI = reactive({
  active: false,
  pointer: false,
  scope: null as HTMLElement | null,
  x: 0,
  y: 0,
  editing: null as HTMLInputElement | HTMLTextAreaElement | null,
  draft: '',
});
