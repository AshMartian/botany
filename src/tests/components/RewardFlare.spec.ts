import { freshStorage } from '../persistence/gameStorage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import RewardFlare from '@/views/gui/RewardFlare.vue';
import { useColonyStore } from '@/stores/colonyStore';
import { clearResourceFeedback, completeResourceAction } from '@/services/ActionFeedback';

freshStorage();

beforeEach(() => { vi.useFakeTimers({toFake:['setTimeout','clearTimeout']}); setActivePinia(createPinia()); clearResourceFeedback(); });
afterEach(() => { cleanup(); clearResourceFeedback(); vi.useRealTimers(); });

it('shows each XP gain and successful resource pickup, then removes the flares', async () => {
  const view = render(RewardFlare);
  const colony = useColonyStore();
  await colony.earn(2);
  await nextTick();
  await colony.earn(3);
  const action = { key: 'F', text: 'Collect', icon: 'collect' as const };
  completeResourceAction(action, [{ itemId: 'iron_ore', delta: 1 }, { itemId: 'water_ice', delta: 2 }]);
  completeResourceAction(action, [{ itemId: 'regolith', delta: -1 }]);
  await nextTick();
  expect(view.getAllByTestId('xp-flare').map((el) => el.textContent)).toEqual(['+2 XP', '+3 XP']);
  expect(view.getAllByTestId('resource-flare')).toHaveLength(2);
  expect(view.container.querySelector('[data-item-id="iron_ore"]')).not.toBeNull();
  vi.advanceTimersByTime(2000);
  await nextTick();
  expect(view.queryByTestId('xp-flare')).toBeNull();
  expect(view.queryByTestId('resource-flare')).toBeNull();
});
