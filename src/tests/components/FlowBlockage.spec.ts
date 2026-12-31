import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { render } from '@testing-library/vue';
import { blockedFlowHint } from '@/models/machines/ConnectionReadout';
import type { Reading } from '@/models/machines/AutomationFlow';
import FlowBlockage from '@/views/gui/FlowBlockage.vue';

function hint(signal: Reading) {
  const entry = { id: 'mill', title: 'Mill', signal };
  const result = blockedFlowHint(entry.id, [entry], () => undefined, {});
  if (!result) throw Error('Expected a blockage hint');
  return result;
}

it('pairs each shortage with artwork and text in drone and Flow views, then clears stale icons', async () => {
  const props = {
    hint: hint({
      state: 'blocked',
      label: 'Need 3 Regolith',
      detail: 'Load from your pack.',
      missing: [
        { itemId: 'regolith', quantity: 3 },
        { itemId: 'water', quantity: 1 },
      ],
    }),
    target: 'mill',
    revision: 1,
    open: false,
    summaryShown: false,
  };
  const view = render(FlowBlockage, { props });
  const panel = view.getByRole('tooltip');
  const icons = () => [...panel.querySelectorAll('img')].map((el) => el.dataset.itemId);
  expect(icons()).toEqual(['regolith', 'water']);
  expect(panel.textContent).toContain('Need 3 Regolith');
  expect(panel.textContent).toContain('1 Water');
  expect(panel.querySelector('img')?.alt).toBe('');
  await view.rerender({ ...props, open: true, summaryShown: true });
  expect(icons()).toEqual(['regolith', 'water']);
  expect(panel.textContent).toContain('Load from your pack.');
  await view.rerender({
    ...props,
    hint: hint({ state: 'blocked', label: 'No grid power', detail: 'Enable a generator.' }),
  });
  expect(icons()).toEqual([]);
  expect(panel.textContent).not.toContain('Water');
  expect(panel.textContent).toContain('Enable a generator.');
});
