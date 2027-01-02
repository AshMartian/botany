import { expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/vue';
import { snapConveyor } from '@/models/building/ConveyorSnap';
import { conveyorLimits } from '@/models/building/ConveyorGeometry';
import type { SiteLine } from '@/models/building/SitePlan';
import { AutomationRegistry, type AutomationConveyorPort } from '@/models/machines/AutomationSDK';
import { StorageAutomation } from '@/models/machines/MachineAutomation';
import LineEndpoints from '@/views/gui/LineEndpoints.vue';
import { conveyorRate, nominalRate } from '@/views/gui/ConveyorRates';
import ConveyorHeight from '@/views/gui/ConveyorHeight.vue';

const line: SiteLine = {
  id: 'horizontal',
  kind: 'belt',
  from: 'a',
  to: 'b',
  auto: true,
  reserve: 0,
  item: 'iron',
  fast: false,
  bends: [],
  sections: 2,
  progress: 0,
  paused: false,
};
const point = (z: number, y = 0.29, x = 5) => ({ x, y, z });
const deck = { line, path: [point(0, 0.29, 0), point(0, 0.29, 12)] };
it('joins only an endpoint on the selected deck and never merges an incidental bend or stack', () => {
  const high = {
    line: { ...line, id: 'overpass' },
    path: deck.path.map((p) => ({ ...p, y: p.y + 3 })),
  };
  expect(snapConveyor(point(0), [deck], false)).toBeUndefined();
  expect(snapConveyor(point(0, 3.29), [deck], true)).toBeUndefined();
  expect(snapConveyor(point(0, 0.29 + conveyorLimits.clearance), [deck], true)).toBeUndefined();
  expect(snapConveyor(point(0.15, 3.29), [deck, high], true)).toMatchObject({
    kind: 'join',
    line: high.line,
    point: point(0, 3.29),
  });
  expect(snapConveyor(point(0), [deck, high], true, undefined, 'overpass')).toBeUndefined();
});
it('holds a snap through jitter and switches between a tap and an independent parallel deck', () => {
  const tap = snapConveyor(point(0.4), [deck], true);
  expect(tap).toMatchObject({ kind: 'join', point: point(0) });
  expect(snapConveyor(point(0.86), [deck], true, tap)?.kind).toBe('join');
  const parallel = snapConveyor(point(1.2), [deck], true, tap);
  expect(parallel).toMatchObject({ kind: 'parallel', point: point(conveyorLimits.spacing) });
  expect(snapConveyor(point(2.05), [deck], true, parallel)?.kind).toBe('parallel');
  expect(snapConveyor(point(2.05), [deck], true)).toBeUndefined();
  expect(snapConveyor(point(-1.7), [deck], false)?.point.z).toBe(-conveyorLimits.spacing);
  expect(snapConveyor(point(1.4, 0.29, 20), [deck], true)).toBeUndefined();
});
it('offers a port chooser only when the class supplies multiple usable sockets in that direction', async () => {
  class Tower extends StorageAutomation {
    conveyorPorts(): AutomationConveyorPort[] {
      return [
        { id: 'inlet', label: 'Feed', direction: 'in', offset: { x: 0, y: 0.29, z: 0 } },
        { id: 'low', label: 'Floor', direction: 'out', offset: { x: 0, y: 0.29, z: 0 } },
        { id: 'roof', label: 'Roof', direction: 'out', offset: { x: 2, y: 4, z: 0 } },
      ];
    }
  }
  const blueprintId = 'test-ui-tower';
  AutomationRegistry.register(blueprintId, new Tower());
  const site = { blueprintId, position: point(0) };
  try {
    const ui = render(LineEndpoints, {
      props: {
        fromSite: { id: 'a', ...site },
        toSite: { id: 'b', ...site },
        draft: line,
        locked: false,
        sources: [{ value: 'a', label: 'Tower A' }],
        destinations: [{ value: 'b', label: 'Tower B' }],
      },
    });
    expect(ui.queryByLabelText('Destination port')).toBeNull();
    await fireEvent.click(ui.getByRole('combobox', { name: 'Source port' }));
    expect(ui.queryByRole('option', { name: /Feed/ })).toBeNull();
    await fireEvent.click(ui.getByRole('option', { name: /Roof/ }));
    expect(ui.emitted().socket).toEqual([[true, 'roof']]);
    ui.unmount();
  } finally {
    AutomationRegistry.unregister(blueprintId);
  }
});
it('height changes are separate from Ground and explicit removal', async () => {
  const ui = render(ConveyorHeight, {
    props: { index: 1, height: 1, ground: false, disabled: false },
  });
  await fireEvent.click(ui.getByRole('button', { name: /Increase .* by 0\.1/ }));
  await fireEvent.click(ui.getByRole('button', { name: /Decrease .* by 0\.1/ }));
  await fireEvent.click(ui.getByText('Ground'));
  expect(ui.emitted().height).toEqual([[1.1], [0.9], []]);
  expect(ui.emitted().remove).toBeUndefined();
  await fireEvent.click(ui.getByText('Remove'));
  expect(ui.emitted().remove).toHaveLength(1);
  ui.unmount();
});

it('separates full-drive span limits from live rates and unsurveyed fittings', () => {
  const short = { ...line, surveyLength: 6 };
  const long = { ...line, surveyLength: 12 };
  expect(nominalRate(false, true, { ...line, surveyLength: 1 })).toBe('Max 60/min');
  expect(nominalRate(true, true, { ...line, surveyLength: 1 })).toBe('Max 60/min');
  expect(nominalRate(false, true, { ...line, surveyLength: 5 })).toBe('Max 20/min');
  expect(nominalRate(false, true, { ...line, surveyLength: 14 })).toBe('Max 8.5/min');
  expect(nominalRate(false, true, short)).toBe('Max 20/min');
  expect(nominalRate(false, true, long)).toBe('Max 10/min');
  expect(nominalRate(true, true, long)).toBe('Max 20/min');
  expect(nominalRate(false, false, long)).toBe('Max 15/min');
  expect(nominalRate(true, false, long)).toBe('Max 30/min');
  expect(nominalRate(false, true)).toBe('Standard');
  expect(conveyorRate(0, short)).toBe(0);
  expect(conveyorRate(0.5, long)).toBe(5);
  expect(conveyorRate(0)).toBe(0);
});
