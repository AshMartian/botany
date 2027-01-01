import { fireEvent, render } from '@testing-library/vue';
import { expect, it } from 'vitest';
import ConveyorHeight from '@/views/gui/ConveyorHeight.vue';
it.each([true, false])(
  'Escape restores the focused bend, preserving its Ground state (%s)',
  async (ground) => {
    const ui = render(ConveyorHeight, {
      props: { index: 0, height: ground ? 0 : 2, ground, disabled: false, kind: 'pipe' },
    });
    const input = ui.getByRole('spinbutton');
    await fireEvent.focus(input);
    await fireEvent.focusIn(input);
    await fireEvent.input(input, { target: { value: '3' } });
    expect(ui.emitted().height.at(-1)).toEqual([3]);
    await fireEvent.keyDown(input, { key: 'Escape' });
    expect(ui.emitted().height.at(-1)).toEqual([ground ? undefined : 2]);
    await fireEvent.change(input);
    expect(ui.emitted().height.at(-1)).toEqual([ground ? undefined : 2]);
    expect(ui.emitted().remove).toBeUndefined();
  }
);
