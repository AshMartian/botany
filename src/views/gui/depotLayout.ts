import { savedRecord, saveRecord } from '@/services/GameRecords';
import { computed, ref, watch } from 'vue';
import { storageGroup, type StorageGroup } from '@/models/machines/StoragePresentation';
import { BAY_SIZE, PACK_COLUMNS } from './packLayout';

// A slot holds a resource ID only. Quantities, capacity, and transfers always
// come from the production ledger, including when automation empties a slot.
export function useDepotLayout(
  owner: () => [string | null, string],
  held: () => string[],
  catalog: string[]
) {
  const key = computed(() => 'terraform.storage.slots.v1.' + JSON.stringify(owner()));
  const count = Math.max(BAY_SIZE, Math.ceil(catalog.length / PACK_COLUMNS) * PACK_COLUMNS);
  const order = ref<string[]>([]);
  const filter = ref<StorageGroup | 'all'>('all');
  const arranging = ref(false);
  const picked = ref('');
  const temporary = ref(false);
  let revision = 0;
  async function save(slots: string[]) {
    const request = ++revision;
    const target = key.value;
    order.value = slots;
    try {
      await saveRecord(target, slots);
      if (request !== revision || key.value !== target) return;
      temporary.value = false;
    } catch {
      if (request === revision && key.value === target) temporary.value = true;
    }
  }
  watch(
    key,
    () => {
      arranging.value = false;
      picked.value = '';
      filter.value = 'all';
      temporary.value = false;
      let stored: unknown;
      try {
        stored = savedRecord(key.value) ?? [];
      } catch {
        stored = [];
      }
      const seen = new Set<string>();
      order.value = Array.from({ length: count }, (_, i) => {
        const id = Array.isArray(stored) && stored[i];
        if (!catalog.includes(id) || seen.has(id)) return '';
        seen.add(id);
        return id;
      });
    },
    { immediate: true, flush: 'sync' }
  );
  // Remember depleted locations for incoming deliveries. Relinquish an
  // unused reservation if a new type would otherwise have no free slot.
  watch(
    [key, () => held().join('|')],
    () => {
      const ids = held();
      const slots = [...order.value];
      let changed = false;
      for (const id of ids) {
        if (slots.includes(id) || !catalog.includes(id)) continue;
        const open = slots.indexOf('');
        const index = open < 0 ? slots.findIndex((item) => !ids.includes(item)) : open;
        if (index >= 0) {
          slots[index] = id;
          changed = true;
        }
      }
      if (changed) save(slots);
      if (!ids.includes(picked.value)) picked.value = '';
    },
    { immediate: true }
  );
  const layout = computed(() =>
    filter.value === 'all'
      ? order.value
      : order.value.filter((id) => held().includes(id) && storageGroup(id) === filter.value)
  );
  function move(id: string, to: number) {
    const slots = [...order.value];
    const from = slots.indexOf(id);
    if (
      filter.value !== 'all' ||
      !held().includes(id) ||
      from < 0 ||
      !Number.isInteger(to) ||
      to < 0 ||
      to >= slots.length
    )
      return;
    [slots[to], slots[from]] = [slots[from], slots[to]];
    save(slots);
    picked.value = '';
  }
  function choose(id: string) {
    if (!picked.value) picked.value = id;
    else move(picked.value, order.value.indexOf(id));
  }
  function toggle() {
    filter.value = 'all';
    picked.value = '';
    arranging.value = !arranging.value;
  }
  return { layout, filter, arranging, picked, temporary, move, choose, toggle };
}
