<script lang="ts">
export type IconSelectValue = string | number | boolean;
export interface IconSelectOption {
  value: IconSelectValue;
  label: string;
  description?: string;
  item?: string;
  image?: string;
  icon?: InstanceType<typeof WorldBuildIcon>['$props']['name'];
  disabled?: boolean;
}
let selectId = 0;
export default { inheritAttrs: false };
</script>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useAttrs, watch } from 'vue';
import ResourceItemIcon from './ResourceItemIcon.vue';
import WorldBuildIcon from './WorldBuildIcon.vue';
const attrs = useAttrs();
const controlAttrs = () =>
  Object.fromEntries(Object.entries(attrs).filter(([key]) => key !== 'class' && key !== 'style'));
const props = withDefaults(
  defineProps<{
    modelValue: IconSelectValue;
    label: string;
    options: IconSelectOption[];
    placeholder?: string;
    disabled?: boolean;
    busy?: boolean;
    groupBusy?: boolean;
  }>(),
  { placeholder: 'Choose an option', disabled: false }
);
const emit = defineEmits<{
  (e: 'update:modelValue', value: IconSelectValue): void;
  (e: 'change', value: IconSelectValue): void;
}>();
const id = `icon-select-${++selectId}`;
const open = ref(false),
  query = ref(''),
  active = ref(0);
const trigger = ref<HTMLButtonElement>(),
  panel = ref<HTMLElement>(),
  search = ref<HTMLInputElement>();
const selected = computed(() => props.options.find((option) => option.value === props.modelValue));
const filtered = computed(() =>
  props.options.filter((option) =>
    `${option.label} ${option.description ?? ''}`
      .toLocaleLowerCase()
      .includes(query.value.toLocaleLowerCase())
  )
);
const searchable = computed(() => props.options.length > 8);
const placement = ref<Record<string, string>>({});
function position() {
  if (!trigger.value || !open.value) return;
  const rect = trigger.value.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, 280), window.innerWidth - 16);
  const above = rect.top - 12,
    below = window.innerHeight - rect.bottom - 12;
  const up = below < 260 && above > below;
  placement.value = {
    position: 'fixed',
    width: `${width}px`,
    left: `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`,
    maxHeight: `${Math.max(44, Math.min(420, up ? above : below))}px`,
    ...(up
      ? { bottom: `${window.innerHeight - rect.top + 4}px` }
      : { top: `${rect.bottom + 4}px` }),
  };
}
function reveal() {
  nextTick(() =>
    panel.value
      ?.querySelector<HTMLElement>(`[data-index="${active.value}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  );
}
function move(delta: number) {
  const length = filtered.value.length;
  for (let count = 0; count < length; count++) {
    active.value = (active.value + delta + length) % length;
    if (!filtered.value[active.value].disabled) break;
  }
  reveal();
}
async function show(last = false) {
  if (props.disabled || props.busy) return;
  query.value = '';
  open.value = true;
  active.value = filtered.value.findIndex(
    (option) => option.value === props.modelValue && !option.disabled
  );
  if (active.value < 0) {
    active.value = last ? 0 : -1;
    move(last ? -1 : 1);
  }
  position();
  await nextTick();
  if (searchable.value) search.value?.focus();
  reveal();
}
function close(restore = false) {
  open.value = false;
  if (restore) nextTick(() => trigger.value?.focus());
}
function choose(option?: IconSelectOption) {
  if (!option || option.disabled || props.disabled || props.busy) return;
  if (option.value !== props.modelValue) {
    emit('update:modelValue', option.value);
    emit('change', option.value);
  }
  close(true);
}
function keydown(event: KeyboardEvent) {
  const key = event.key;
  // Preserve the enclosing dialog's Escape and focus trap when the picker is closed.
  if (
    (key === 'Escape' && !open.value) ||
    (key === 'Tab' && !panel.value?.contains(event.target as Node))
  ) {
    if (key === 'Tab') close();
    return;
  }
  event.stopPropagation();
  if (key === 'Escape' && open.value) {
    event.preventDefault();
    close(true);
  } else if (key === 'Tab') {
    if (open.value && panel.value?.contains(event.target as Node)) {
      event.preventDefault();
      const scope = trigger.value?.closest('[role=dialog]') ?? document;
      const controls = Array.from(
        scope.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex="0"]'
        )
      ).filter(
        (el) =>
          !panel.value?.contains(el) && el.getClientRects().length > 0 && !el.closest('[inert]')
      );
      const index = trigger.value ? controls.indexOf(trigger.value) : -1;
      const next = controls[index + (event.shiftKey ? -1 : 1)];
      close();
      nextTick(() => (next ?? trigger.value)?.focus());
    } else close();
  } else if (key === 'ArrowDown' || key === 'ArrowUp') {
    event.preventDefault();
    if (!open.value) show(key === 'ArrowUp');
    else move(key === 'ArrowDown' ? 1 : -1);
  } else if (open.value && (key === 'Home' || key === 'End')) {
    event.preventDefault();
    active.value = key === 'Home' ? -1 : 0;
    move(key === 'Home' ? 1 : -1);
  } else if (open.value && (key === 'Enter' || (key === ' ' && event.target === trigger.value))) {
    event.preventDefault();
    choose(filtered.value[active.value]);
  } else if (!open.value && (key === 'Enter' || key === ' ')) {
    event.preventDefault();
    show();
  }
}
function outside(event: Event) {
  if (
    !panel.value?.contains(event.target as Node) &&
    !trigger.value?.contains(event.target as Node)
  )
    close();
}
watch(query, () => {
  active.value = -1;
  move(1);
});
watch(
  () => props.disabled || props.busy,
  (value) => {
    if (value) close();
  }
);
watch(open, (value) => {
  if (value) {
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
  } else {
    document.removeEventListener('pointerdown', outside);
    window.removeEventListener('resize', position);
    window.removeEventListener('scroll', position, true);
  }
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside);
  window.removeEventListener('resize', position);
  window.removeEventListener('scroll', position, true);
});
</script>
<template>
  <div class="icon-select" :class="$attrs.class" :style="$attrs.style">
    <span :id="id + '-label'" class="select-label">{{ label }}</span>
    <button
      v-bind="controlAttrs()"
      :id="id"
      :data-value="String(modelValue)"
      ref="trigger"
      class="select-trigger"
      type="button"
      role="combobox"
      :aria-label="$attrs['aria-label'] || label"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="id + '-options'"
      :aria-activedescendant="open && active >= 0 ? id + '-option-' + active : undefined"
      :disabled="disabled"
      :aria-busy="busy || undefined"
      :aria-disabled="busy || undefined"
      @click="open ? close() : show()"
      @keydown="keydown"
      @keyup.stop
    >
      <slot name="trigger" :selected="selected">
        <slot name="selected" :option="selected">
          <img v-if="selected?.image" class="select-art" :src="selected.image" alt="" />
          <ResourceItemIcon v-else-if="selected?.item" :item="selected.item" decorative />
          <WorldBuildIcon v-else :name="selected?.icon || 'cargo'" />
          <span class="select-copy"
            ><b>{{ selected?.label || placeholder }}</b
            ><small v-if="selected?.description">{{ selected.description }}</small></span
          >
        </slot>
        <span v-if="busy && !groupBusy" class="save-progress" role="status">Saving…</span>
        <svg
          class="select-chevron"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </slot>
    </button>
    <Teleport to="body">
      <div
        v-if="open"
        ref="panel"
        class="icon-select-popup"
        :style="placement"
        @keydown="keydown"
        @keyup.stop
        @pointerdown.stop
      >
        <input
          v-if="searchable"
          ref="search"
          v-model="query"
          class="select-search"
          type="search"
          :aria-label="`Search ${label}`"
          :aria-controls="id + '-options'"
          :aria-activedescendant="active >= 0 ? id + '-option-' + active : undefined"
          placeholder="Search options…"
          autocomplete="off"
        />
        <div :id="id + '-options'" role="listbox" :aria-label="label" class="select-options">
          <button
            v-for="(option, index) in filtered"
            :id="id + '-option-' + index"
            :key="String(option.value)"
            type="button"
            role="option"
            tabindex="-1"
            :data-index="index"
            :data-value="String(option.value)"
            :aria-selected="option.value === modelValue"
            :aria-disabled="option.disabled || undefined"
            :class="{ highlighted: index === active, unavailable: option.disabled }"
            @pointermove="active = index"
            @click="choose(option)"
          >
            <img v-if="option.image" class="select-art" :src="option.image" alt="" />
            <ResourceItemIcon v-else-if="option.item" :item="option.item" decorative />
            <WorldBuildIcon v-else :name="option.icon || 'cargo'" />
            <span class="select-copy"
              ><b>{{ option.label }}</b
              ><small v-if="option.description">{{ option.description }}</small></span
            >
            <WorldBuildIcon v-if="option.value === modelValue" name="check" />
          </button>
          <p v-if="!filtered.length" role="status">No matching options</p>
        </div>
        <slot name="footer" />
      </div>
    </Teleport>
  </div>
</template>
<style scoped>
.icon-select {
  min-width: 0;
  display: grid;
  gap: 6px;
  flex: 1 1 200px;
  color: inherit;
}
.select-label {
  font-size: 0.85rem;
  font-weight: 600;
}
.icon-select .select-trigger {
  width: 100%;
  min-width: 0;
  min-height: 52px;
  display: flex;
  align-items: center;
  gap: 9px;
  text-align: left;
  padding: 8px 10px;
  border: 1px solid #587889;
  border-radius: 7px;
  color: #e4f4fa;
  background: #142e3e;
  cursor: pointer;
  font: inherit;
}
.select-copy {
  display: grid;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.select-copy b {
  font-size: 0.9rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.select-copy small {
  color: #b8d1df;
  font-size: 0.78rem;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.save-progress {
  font-size: 12px;
  color: #b8d1df;
}
.select-chevron {
  width: 18px;
  height: 18px;
  flex: none;
}
.icon-select-popup {
  z-index: 2147483000;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  padding: 6px;
  overflow: hidden;
  border: 1px solid #64899e;
  border-radius: 10px;
  background: #102634;
  color: #e4f4fa;
  box-shadow: 0 10px 36px #0009;
  font-family: system-ui, sans-serif;
}
.select-options {
  overflow: auto;
  min-height: 0;
  overscroll-behavior: contain;
}
.select-search {
  box-sizing: border-box;
  flex: none;
  width: 100%;
  min-height: 44px;
  margin-bottom: 6px;
  border: 1px solid #587889;
  border-radius: 6px;
  padding: 8px;
  background: #0c1c28;
  color: #e4f4fa;
  font: inherit;
  font-size: 16px;
}
.select-options button {
  box-sizing: border-box;
  display: flex;
  width: 100%;
  min-height: 52px;
  align-items: center;
  gap: 10px;
  padding: 9px;
  text-align: left;
  background: transparent;
  color: inherit;
  font: inherit;
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
}
.select-options button.highlighted {
  background: #264e64;
  border-color: #6eacbf;
}
.select-options button[aria-selected='true'] {
  background: #1b4050;
}
.select-options button.unavailable {
  opacity: 0.5;
  cursor: not-allowed;
}
.select-options p {
  padding: 8px;
}
.icon-select :is(button, input):focus-visible,
.icon-select-popup :is(button, input):focus-visible {
  outline: 2px solid #87dfef;
  outline-offset: 2px;
}
.select-trigger:disabled {
  opacity: 0.5;
  cursor: default;
}
.select-art,
:deep(.resource-item-icon) {
  width: 32px;
  height: 32px;
  flex: none;
  object-fit: contain;
  border-radius: 6px;
}
</style>
