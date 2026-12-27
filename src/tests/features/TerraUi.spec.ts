import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useTerraUiStore } from '@/stores/terraUiStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';

beforeEach(() => {
  setActivePinia(createPinia());
});

it('switches between equipment, a requested chassis part and discoveries without losing selection or gear', () => {
  const ui = useTerraUiStore(),
    inventory = useInventoryStore(),
    machine = useMachineStore();
  ui.selectedStackId = 'owned-tool';
  ui.inventoryPage = 3;
  ui.previewAngle = 2.1;
  inventory.setActiveHotbarSlot(4);
  const before = JSON.stringify(inventory.items);
  ui.openEquipment();
  expect(inventory.isOpen).toBe(true);
  ui.openWorkshop('back');
  expect(inventory.isOpen).toBe(false);
  expect(machine.workshop).not.toBeNull();
  expect(ui.workshopPart).toBe('back');
  if (!machine.workshop) throw Error('Workshop camera missing');
  machine.workshop.yaw = 1.7;
  machine.workshop.pitch = 0.4;
  machine.workshop.zoom = 0.7;
  ui.openDiscoveries();
  expect(ui.tab).toBe('discoveries');
  expect(machine.isOpen).toBe(true);
  expect(machine.workshop).toBeNull();
  ui.openEquipment();
  expect(machine.isOpen).toBe(false);
  expect(inventory.isOpen).toBe(true);
  expect(ui.selectedStackId).toBe('owned-tool');
  expect(ui.inventoryPage).toBe(3);
  expect(ui.previewAngle).toBe(2.1);
  ui.openWorkshop();
  expect(machine.workshop).toEqual({ yaw: 1.7, pitch: 0.4, zoom: 0.7 });
  expect(inventory.activeHotbarSlot).toBe(4);
  expect(JSON.stringify(inventory.items)).toBe(before);
});

it('captures separate equipment and discoveries scroll positions and leaves Colony reachable', () => {
  const ui = useTerraUiStore();
  const panel = document.createElement('div');
  panel.className = 'inventory-panel';
  panel.scrollTop = 145;
  const pack = document.createElement('div');
  pack.className = 'inventory-content';
  pack.scrollTop = 82;
  panel.append(pack);
  document.body.append(panel);
  try {
    ui.openDiscoveries();
    expect(ui.inventoryScroll).toBe(145);
    expect(ui.packScroll).toBe(82);
    panel.remove();
    const dialog = document.createElement('div');
    dialog.className = 'machine-menu-container';
    const content = document.createElement('main');
    content.className = 'machine-content';
    content.scrollTop = 210;
    dialog.append(content);
    document.body.append(dialog);
    try {
      ui.openColony();
      expect(ui.discoveriesScroll).toBe(210);
      expect(ui.tab).toBe('colony');
      expect(useMachineStore().activeBlueprintId).toBe('terr_a');
    } finally {
      dialog.remove();
    }
  } finally {
    panel.remove();
  }
});
