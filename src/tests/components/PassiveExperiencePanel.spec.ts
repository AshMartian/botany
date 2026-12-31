import { afterEach, beforeEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { useColonyStore } from '@/stores/colonyStore';
import PassiveExperiencePanel from '@/views/gui/PassiveExperiencePanel.vue';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
afterEach(cleanup);
it('shows the next review and a keyboard/touch-accessible breakdown of projected rewards', async () => {
  const colony = useColonyStore();
  colony.data.passiveExperience = {
    ...colony.data.passiveExperience,
    seconds: 100,
    factoryUnits: 10,
    healthySeconds: 95,
    currentlyWell: true,
  };
  const view = render(PassiveExperiencePanel);
  expect(view.getByText(/3:08 until review/)).toBeTruthy();
  expect(view.getByText('+3 XP projected')).toBeTruthy();
  const toggle = view.getByRole('button', { name: /reward details/i });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(view.getByText(/Factory · 10 \/ 15 work/)).toBeTruthy();
  expect(view.getByText(/Wellbeing · 95 \/ 231 healthy seconds/)).toBeTruthy();
  await fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(view.queryByText(/Factory · 10/)).toBeNull();
});

it('closes a hover preview without moving the pointer and can reopen it', async () => {
  const original = globalThis.matchMedia;
  globalThis.matchMedia = (() => ({ matches: true })) as unknown as typeof matchMedia;
  try {
    const view = render(PassiveExperiencePanel);
    await fireEvent.mouseEnter(view.getByRole('button', { name: 'Reward details' }));
    const button = view.getByRole('button', { name: 'Reward details' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(view.getByText(/healthy seconds/)).toBeTruthy();
    await fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(view.queryByText(/healthy seconds/)).toBeNull();
    await fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    await fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  } finally {
    globalThis.matchMedia = original;
  }
});

it('distinguishes no residents, an unreachable window, and an already earned point', async () => {
  const colony = useColonyStore();
  const view = render(PassiveExperiencePanel);
  const toggle = view.getByRole('button', { name: 'Reward details' });
  await fireEvent.click(toggle);
  expect(view.getByText('No residents')).toBeTruthy();
  colony.data.settlers = 1;
  colony.data.passiveExperience.seconds = 200;
  colony.data.passiveExperience.healthySeconds = 0;
  await fireEvent.click(toggle); // close
  await fireEvent.click(toggle); // reopen with updated state
  expect(view.getByText('Next sol')).toBeTruthy();
  colony.data.passiveExperience.seconds = 240;
  colony.data.passiveExperience.healthySeconds = 231;
  await fireEvent.click(toggle);
  await fireEvent.click(toggle);
  expect(view.getAllByText('+1 XP projected').length).toBeGreaterThan(0);
});
