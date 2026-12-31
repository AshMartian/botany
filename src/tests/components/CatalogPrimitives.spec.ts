import '@testing-library/jest-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/vue';
import { h, ref, nextTick } from 'vue';
import CatalogGrid from '@/views/gui/CatalogGrid.vue';
import CatalogPopover from '@/views/gui/CatalogPopover.vue';
afterEach(() => {
  cleanup();
  document.body.querySelectorAll('[data-anchor]').forEach((el) => el.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function anchor() {
  const el = document.createElement('button');
  el.dataset.anchor = 'true';
  el.textContent = 'Resource tile';
  document.body.append(el);
  return el;
}
it('preserves ordinary tile content without introducing nested interaction roles', () => {
  const view = render(CatalogGrid, {
    slots: { default: () => h('button', { 'data-catalog-tile': '' }, 'Craft Wire') },
  });
  expect(view.getByRole('button', { name: 'Craft Wire' })).toBeVisible();
  expect(view.queryByRole('grid')).toBeNull();
});
it('teleports an accessible nonmodal panel and returns focus while consuming Escape before parent handlers', async () => {
  const target = anchor(),
    open = ref(true),
    parent = vi.fn();
  window.addEventListener('keydown', parent);
  const view = render({
    setup: () => () =>
      h(
        CatalogPopover,
        {
          open: open.value,
          anchor: target,
          label: 'Solar Array',
          onClose: () => {
            open.value = false;
          },
        },
        { default: () => h('button', 'Place structure') }
      ),
  });
  await nextTick();
  expect(document.body.querySelector('.catalog-popover')).toBeTruthy();
  expect(await view.findByRole('dialog', { name: 'Solar Array' })).toHaveAttribute(
    'aria-modal',
    'false'
  );
  await fireEvent.keyDown(view.getByRole('button', { name: 'Close Solar Array' }), {
    key: 'Escape',
  });
  await nextTick();
  expect(parent).not.toHaveBeenCalled();
  expect(target).toHaveFocus();
  expect(view.queryByRole('dialog')).toBeNull();
  window.removeEventListener('keydown', parent);
});
it('emits bridge events, closes from its button, and leaves Tab available to normal navigation', async () => {
  const target = anchor(),
    view = render(CatalogPopover, { props: { open: true, anchor: target, label: 'Iron' } });
  await nextTick();
  const panel = await view.findByRole('dialog');
  await fireEvent.pointerEnter(panel);
  await fireEvent.pointerLeave(panel);
  expect(view.emitted().enter).toHaveLength(1);
  expect(view.emitted().leave).toHaveLength(1);
  const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  panel.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  await fireEvent.click(view.getByRole('button', { name: 'Close Iron' }));
  expect(view.emitted().close).toHaveLength(1);
  await nextTick();
  expect(target).toHaveFocus();
});
it('removes Escape handling when closed or unmounted without closing the parent later', async () => {
  const target = anchor(),
    view = render(CatalogPopover, { props: { open: true, anchor: target, label: 'Wire' } });
  await nextTick();
  await view.rerender({ open: false });
  await fireEvent.keyDown(window, { key: 'Escape' });
  expect(view.emitted().close).toBeUndefined();
  view.unmount();
  const e = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  window.dispatchEvent(e);
  expect(e.defaultPrevented).toBe(false);
});

it('keeps focus inside a saving dialog when dismissal is unavailable', async () => {
  const target = anchor();
  const view = render(CatalogPopover, {
    props: { open: true, anchor: target, label: 'Saving ingredient', dismissible: false },
    slots: { default: () => h('button', { 'data-testid': 'context' }, 'Current context') },
  });
  await nextTick();
  const control = view.getByTestId('context');
  control.focus();
  expect(
    ((await view.findByRole('button', { name: 'Close Saving ingredient' })) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  await fireEvent.keyDown(control, { key: 'Escape' });
  expect(view.emitted().close).toBeUndefined();
  expect(control).toHaveFocus();
});

it('suspends portal focus and Escape handling without unmounting an in-flight owner context', async () => {
  const target = anchor();
  const view = render(CatalogPopover, {
    props: { open: true, anchor: target, label: 'Pending context' },
    slots: { default: () => h('input', { 'data-testid': 'kept-input', value: 'kept draft' }) },
  });
  await view.findByRole('dialog');
  await view.rerender({ suspended: true });
  expect(view.getByTestId('kept-input')).toHaveValue('kept draft');
  expect(view.queryByRole('dialog')).toBeNull();
  const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(view.emitted().close).toBeUndefined();
  await view.rerender({ suspended: false });
  expect(await view.findByRole('dialog')).toBeVisible();
});

it('gives long ingredient flows the available height without changing ordinary tooltip or desktop docking', async () => {
  vi.stubGlobal('innerWidth', 320);
  vi.stubGlobal('innerHeight', 568);
  const target = anchor(),
    dock = anchor();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this === dock)
      return innerWidth < 620 ? new DOMRect(8, 160, 304, 400) : new DOMRect(834, 8, 438, 804);
    if (this === target) return new DOMRect(16, 260, 90, 92);
    if (this.classList.contains('catalog-popover'))
      return new DOMRect(8, 360, innerWidth < 620 ? 304 : 360, 158);
    if (this.tagName === 'HEADER') return new DOMRect(8, 360, 304, 44);
    return new DOMRect();
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.classList.contains('catalog-popover-body') ? 556 : 0;
  });
  const view = render(CatalogPopover, {
    props: { open: true, anchor: target, dock, label: 'Ingredient' },
  });
  const panel = await view.findByRole('dialog');
  await waitFor(() => expect(panel.style.maxHeight).toBe('200px'));
  await view.rerender({ reading: true });
  await waitFor(() => expect(panel.style.maxHeight).toBe('400px'));
  expect(panel.style.top).toBe('160px');
  expect(panel).toHaveAttribute('data-placement', 'clamped');
  await view.rerender({ reading: false });
  await waitFor(() => expect(panel.style.maxHeight).toBe('200px'));
  vi.stubGlobal('innerWidth', 1280);
  await view.rerender({ reading: true });
  await waitFor(() => expect(panel).toHaveAttribute('data-placement', 'dock-left'));
  expect(panel.style.left).toBe('466px');
});
