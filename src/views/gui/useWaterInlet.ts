import { computed, ref, watch } from 'vue';
import { useColonyStore } from '@/stores/colonyStore';

export function useWaterInlet(target: () => string | null) {
  const colony = useColonyStore();
  const busy = ref(false);
  const error = ref('');
  let revision = 0;
  watch(
    target,
    () => {
      revision++;
      busy.value = false;
      error.value = '';
    },
    { flush: 'sync' }
  );
  const selected = computed<string>({
    get: () => colony.data.inlets[target() ?? ''] ?? '',
    async set(value) {
      const id = target();
      if (!id || busy.value || (colony.data.inlets[id] ?? '') === value) return;
      const request = ++revision;
      busy.value = true;
      error.value = '';
      const ok = await colony.setSite('inlets', id, String(value ?? ''));
      if (request !== revision) return;
      busy.value = false;
      if (!ok) error.value = 'Inlet not saved. Try again.';
    },
  });
  return { selected, busy, error };
}
