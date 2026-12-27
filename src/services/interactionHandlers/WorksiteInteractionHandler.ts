import type { PickingInfo } from '@babylonjs/core';
import { computed, ref } from 'vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { worksiteDelivery } from '@/models/machines/WorksiteDelivery';
import { progressOf } from '@/models/machines/Worksite';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import type { WorldAction } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import type { InteractionHandler } from '../CrosshairService';

function siteId(hit: PickingInfo | null): string | undefined {
  const mesh = hit?.pickedMesh;
  if (!mesh?.metadata?.worksite || mesh.isDisposed() || !mesh.isEnabled()) return;
  return mesh.metadata.buildingId;
}

export class WorksiteInteractionHandler implements InteractionHandler {
  readonly priority = 15;
  private target = ref('');
  private delivering = ref(false);
  private failure = ref('');
  // Freight and inventory changes invalidate this quote. Camera frames alone do not.
  private quote = computed<WorldAction[]>(() => {
    const production = useProductionStore();
    const targetId = this.target.value;
    const site = production.data.worksites?.[targetId];
    if (!site || site.building.id !== targetId) return [];
    const name = BuildRegistry.getById(site.building.blueprintId)?.name ?? 'Construction';
    const { received, total, complete } = progressOf(site);
    const delivery = worksiteDelivery(site, production.data, useInventoryStore().items);
    const available = delivery.some((row) => row.send > 0);
    const finishing = complete || !!site.sealing;
    const disabled = finishing || this.delivering.value || !available;
    const status = finishing
      ? 'Finishing build'
      : this.delivering.value
        ? 'Depositing…'
        : this.failure.value ||
          (available ? '' : delivery.length ? 'No matching items in pack' : 'Delivery in transit');
    return [
      {
        key: 'F',
        targetId,
        icon: 'build',
        text: 'Open build menu',
        detail: name + ' · ' + received + '/' + total,
      },
      {
        key: 'E',
        targetId,
        icon: 'load',
        text: 'Deposit from pack',
        delivery,
        disabled,
        detail: status,
      },
    ];
  });
  canInteract(hit: PickingInfo | null) {
    const id = siteId(hit);
    return !!id && !!useProductionStore().data.worksites?.[id] && !useBuildingStore().isPlacing;
  }
  getActions(hit: PickingInfo | null) {
    const id = siteId(hit) ?? '';
    if (this.target.value !== id) this.failure.value = '';
    this.target.value = id;
    return this.quote.value;
  }
  async onInteract(hit: PickingInfo | null, key?: string) {
    if (!this.canInteract(hit)) return;
    const action = this.getActions(hit).find((a) => a.key === key);
    if (!action?.targetId || action.disabled) return;
    const id = action.targetId;
    if (key === 'F') {
      useBuildingStore().enterWorldBuild(id);
      return;
    }
    const production = useProductionStore();
    this.delivering.value = true;
    this.failure.value = '';
    try {
      const saved = await production.deliverWorksite(id, true);
      if (!saved && this.target.value === id)
        this.failure.value = production.message || 'Delivery failed';
    } catch {
      if (this.target.value === id) this.failure.value = 'Delivery failed';
    } finally {
      this.delivering.value = false;
    }
  }
}
