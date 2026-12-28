import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render } from '@testing-library/vue';
import WorldSupply from '@/views/gui/WorldSupply.vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
it('keeps the generic wind supply panel on loose feedstock and aluminium rather than underground ore', () => {
  const bp = BuildRegistry.getById('wind_turbine_01');
  if (!bp) throw Error('Missing wind blueprint');
  const view = render(WorldSupply, { props: { cost: bp.resourceCost, locked: false } });
  expect(view.getByText('Gather 8 Iron')).toBeTruthy();
  expect(view.getByText('Gather 4 Aluminium')).toBeTruthy();
  expect(view.getByText('Gather 4 Regolith')).toBeTruthy();
  expect(view.queryByText(/^Gather \d+ (?:Silicon|Iron Ore|Silica Ore)$/)).toBeNull();
  expect(view.container.textContent).toContain('loose pieces need no tool');
});
it('preserves the advanced ore-refining guide for photovoltaic construction', () => {
  const bp = BuildRegistry.getById('solar_array_01');
  if (!bp) throw Error('Missing solar blueprint');
  const view = render(WorldSupply, { props: { cost: bp.resourceCost, locked: false } });
  expect(view.getByText('Gather 10 Iron Ore')).toBeTruthy();
  expect(view.getByText('Gather 8 Silica Ore')).toBeTruthy();
  expect(view.queryByText('Gather 4 Aluminium')).toBeNull();
});
