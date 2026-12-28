import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render } from '@testing-library/vue';
import CrosshairTooltip from '@/views/gui/CrosshairTooltip.vue';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore } from '@/stores/playerStore';

beforeEach(() => { setActivePinia(createPinia()); useAppStore().isWorldLoading = false; usePlayerStore().interactions = [{ key:'F',text:'Open habitat',priority:1 }]; });
it('keeps the keyboard prompt on desktop', () => {
  useAppStore().isMobile=false;
  expect(render(CrosshairTooltip).getByText('Open habitat')).toBeTruthy();
});
it('keeps one interactive touch sidebar without duplicating the central overlay', () => {
  useAppStore().isMobile=true;
  const view=render(CrosshairTooltip);
  expect(view.getByRole('group', {name: 'Target actions'}).classList.contains('side')).toBe(true);
  expect(view.getAllByRole('button', {name: 'Open habitat'})).toHaveLength(1);
  expect(view.container.querySelector('.crosshair-tooltip:not(.side)')).toBeNull();
  expect(usePlayerStore().interactions).toEqual([{ key:'F',text:'Open habitat',priority:1 }]);
});
it('always retains explicit placement help on touch screens', () => {
  useAppStore().isMobile=true;
  const view=render(CrosshairTooltip,{props:{placement:true}});
  expect(view.getByRole('status',{name:'Placement controls'})).toBeTruthy();
  expect(view.getByText('Open habitat')).toBeTruthy();
});
