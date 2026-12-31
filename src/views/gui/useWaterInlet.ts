import { computed, ref, watch } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';

export function useWaterInlet(target: () => string | null) {
  const colony = useColonyStore();
  const saving = ref<string>();
  const busy = computed(() => saving.value !== undefined);
  const error = ref('');
  let revision = 0;
  watch(
    target,
    () => {
      revision++;
      saving.value = undefined;
      error.value = '';
    },
    { flush: 'sync' }
  );
  const selected = computed<string>({
    get: () => saving.value ?? colony.data.inlets[target() ?? ''] ?? '',
    async set(value) {
      const id = target();
      if (!id || busy.value || (colony.data.inlets[id] ?? '') === value) return;
      const request = ++revision;
      saving.value = value;
      error.value = '';
      const ok = await colony.setSite('inlets', id, String(value ?? ''));
      if (request !== revision) return;
      saving.value = undefined;
      if (!ok) error.value = 'Inlet not saved. Try again.';
    },
  });
  return { selected, busy, error };
}
