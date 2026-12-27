import { defineStore } from 'pinia';
import type { Part } from '@/models/common/character/BodyParts';
import { useInventoryStore } from './inventoryStore';
import { useMachineStore } from './machineStore';

type WorkshopCamera = { yaw: number; pitch: number; zoom: number };
export type TerraSection = 'equipment' | 'workshop' | 'discoveries' | 'colony';

/** Session navigation and form state. This store never creates or equips gear. */
export const useTerraUiStore = defineStore('terra-ui', {
  state: () => ({
    tab: 'equipment' as TerraSection,
    selectedStackId: null as string | null,
    inventoryPage: 1,
    inventoryScroll: 0,
    packScroll: 0,
    workshopPart: 'chest' as Part | 'surface' | null,
    workshopScroll: 0,
    discoveriesScroll: 0,
    workshopCamera: null as WorkshopCamera | null,
    previewAngle: 0.86,
  }),
  actions: {
    rememberWorkshop(camera?: WorkshopCamera | null) {
      if (camera) this.workshopCamera = { ...camera };
    },
    captureVisibleState() {
      const machine = useMachineStore();
      this.rememberWorkshop(machine.workshop);
      if (typeof document === 'undefined') return;
      const panel = document.querySelector<HTMLElement>('.inventory-panel');
      const pack = panel?.querySelector<HTMLElement>('.inventory-content');
      if (panel) this.inventoryScroll = panel.scrollTop;
      if (pack) this.packScroll = pack.scrollTop;
      const content = document.querySelector<HTMLElement>(
        '.machine-menu-container .machine-content'
      );
      if (content && machine.workshop) this.workshopScroll = content.scrollTop;
      if (content && this.tab === 'discoveries') this.discoveriesScroll = content.scrollTop;
    },
    freeCursor() {
      if (typeof document !== 'undefined' && document.pointerLockElement)
        document.exitPointerLock?.();
    },
    openEquipment() {
      this.captureVisibleState();
      this.freeCursor();
      useMachineStore().closeMachine();
      this.tab = 'equipment';
      useInventoryStore().isInventoryOpen = true;
    },
    openWorkshop(part?: Part) {
      this.captureVisibleState();
      this.freeCursor();
      useInventoryStore().isInventoryOpen = false;
      if (part) this.workshopPart = part;
      const machine = useMachineStore();
      const camera = this.workshopCamera ? { ...this.workshopCamera } : null;
      machine.openWorkshop();
      if (camera && machine.workshop) Object.assign(machine.workshop, camera);
      this.tab = 'workshop';
      // A requested part starts at its controls. Ordinary tab changes restore scroll.
      if (part) this.workshopScroll = 0;
    },
    openDiscoveries() {
      this.captureVisibleState();
      this.freeCursor();
      useInventoryStore().isInventoryOpen = false;
      useMachineStore().openMachine('terr_a', 'terr_a');
      this.tab = 'discoveries';
    },
    openColony() {
      this.captureVisibleState();
      this.freeCursor();
      useInventoryStore().isInventoryOpen = false;
      useMachineStore().openMachine('terr_a', 'terr_a');
      this.tab = 'colony';
    },
  },
});
