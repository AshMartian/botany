import { computed } from 'vue';
import { materialId } from '@/models/machines/MaterialAccess';
import { useMaterialStore } from '@/stores/materialStore';

// Construction and connections use the same eligible storage and pack-first split.
export function useMaterialQuote(cost: () => Record<string, number>) {
  const materials = useMaterialStore();
  const snapshot = computed(() => materials.accessSnapshot(cost()));
  const rows = computed(() =>
    Object.entries(cost()).map(([name, needed]) => {
      const id = materialId(name);
      const personal = snapshot.value.personal[id] ?? 0,
        storage = snapshot.value.storage[id] ?? 0;
      const packAllocated = Math.min(personal, needed);
      return {
        id,
        name,
        needed,
        personal,
        storage,
        missing: snapshot.value.missing[id] ?? 0,
        available: snapshot.value.available[id] ?? 0,
        packAllocated,
        storageAllocated: Math.min(storage, needed - packAllocated),
      };
    })
  );
  return { snapshot, rows };
}
