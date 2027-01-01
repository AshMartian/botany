import type { DroneControls } from '@/services/DroneControls';
import { shallowRef } from 'vue';

export interface HubCardTarget {
  kind: 'build' | 'craft';
  id: string;
}
/** Presentation request only: resource ownership and progression remain in their stores. */
export const hubCardTarget = shallowRef<HubCardTarget | null>(null);
export function requestHubCard(kind: HubCardTarget['kind'], id: string) {
  hubCardTarget.value = { kind, id };
}
export function finishHubCard(target: HubCardTarget) {
  if (hubCardTarget.value === target) hubCardTarget.value = null;
}
export interface MachineSectionTarget {
  buildingId: string;
  section: string;
  orderRecipe?: string;
  recipe?: { id: string; batches: number };
}
/** Focus a task after a console transition without opening another dialog. */
export const machineSectionTarget = shallowRef<MachineSectionTarget | null>(null);
export function requestMachineSection(
  buildingId: string,
  section: string,
  recipe?: string | MachineSectionTarget['recipe']
) {
  machineSectionTarget.value = typeof recipe === 'string'
    ? { buildingId, section, orderRecipe: recipe }
    : { buildingId, section, recipe };
}
export function finishMachineSection(target: MachineSectionTarget) {
  if (machineSectionTarget.value === target) machineSectionTarget.value = null;
}

/** The build dialog can open directly on a live worksite shortage. */
export interface WorksiteTarget {
  siteId: string;
  item: string;
  packOnly: boolean;
}
export const worksiteTarget = shallowRef<WorksiteTarget | null>(null);

/** While the catalog makes the drone UI inert, only its camera can still receive drags. */
export const droneMenuCamera = shallowRef<{
  controls: DroneControls;
  move(dx: number, dy: number, pan: boolean): void;
}>();
