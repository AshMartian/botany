import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberHandledTouch, rememberHandledPointer } from '@/views/gui/HandledTouchClick';
import { TouchActionGesture } from '@/views/gui/TouchActionGesture';
function touchClick(target: HTMLElement, id: number, type = 'touch', detail = 1) {
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true,
    detail,
    clientX: 10,
    clientY: 10,
  });
  Object.defineProperties(event, { pointerId: { value: id }, pointerType: { value: type } });
  target.dispatchEvent(event);
  return event;
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.advanceTimersByTime(1000);
  vi.useRealTimers();
  document.body.replaceChildren();
});
describe('handled touch click capture', () => {
  it('guards an explicitly handled mouse hold without consuming a fresh mouse press', () => {
    const target = document.createElement('button'),
      run = vi.fn();
    document.body.append(target);
    target.addEventListener('click', run);
    rememberHandledPointer(970, 10, 10, 'mouse');
    touchClick(target, 970, 'mouse');
    expect(run).not.toHaveBeenCalled();
    const down = Object.assign(new Event('pointerdown', { bubbles: true }), {
      pointerId: 970,
      pointerType: 'mouse',
    });
    target.dispatchEvent(down);
    touchClick(target, 970, 'mouse');
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('survives source removal and blocks only that finger in a different component', () => {
    const source = document.createElement('button'),
      dialogButton = document.createElement('button');
    document.body.append(source);
    const gesture = new TouchActionGesture(),
      open = vi.fn(),
      close = vi.fn();
    dialogButton.addEventListener('click', close);
    const pointer = {
      pointerId: 920,
      pointerType: 'touch',
      currentTarget: source,
      clientX: 10,
      clientY: 10,
      preventDefault: vi.fn(),
    } as unknown as PointerEvent;
    gesture.start(pointer, 'open');
    gesture.end(pointer, 'open', () => {
      open();
      source.remove();
      document.body.append(dialogButton);
      gesture.dispose();
    });
    expect(touchClick(dialogButton, 920).defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    touchClick(dialogButton, 921);
    expect(close).toHaveBeenCalledTimes(1);
    touchClick(dialogButton, 920, 'mouse');
    touchClick(dialogButton, 920, 'touch', 0);
    expect(close).toHaveBeenCalledTimes(3);
  });
  it('expires and removes its capture listeners after the short compatibility window', () => {
    const target = document.createElement('button'),
      run = vi.fn(),
      remove = vi.spyOn(document, 'removeEventListener');
    target.addEventListener('click', run);
    document.body.append(target);
    rememberHandledTouch(930, 10, 10);
    touchClick(target, 931);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(801);
    touchClick(target, 930);
    expect(run).toHaveBeenCalledTimes(2);
    expect(
      remove.mock.calls.some(([type, , capture]) => type === 'click' && capture === true)
    ).toBe(true);
    remove.mockRestore();
  });
  it('guards legacy touch clicks by location but accepts a new real mouse pointer', () => {
    const target = document.createElement('button'),
      run = vi.fn();
    target.addEventListener('click', run);
    document.body.append(target);
    rememberHandledTouch(940, 10, 10);
    touchClick(target, 0, '');
    expect(run).not.toHaveBeenCalled();
    rememberHandledTouch(940, 10, 10);
    const mouse = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(mouse, 'pointerType', { value: 'mouse' });
    target.dispatchEvent(mouse);
    touchClick(target, 0, '');
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('consumes a mouse-style WebKit compatibility click only until a real mouse press', () => {
    const target = document.createElement('button'),
      run = vi.fn();
    target.addEventListener('click', run);
    document.body.append(target);
    rememberHandledTouch(941, 10, 10);
    // WebKit can label the touch's click as mouse without a mouse pointerdown.
    expect(touchClick(target, 1, 'mouse').defaultPrevented).toBe(true);
    expect(run).not.toHaveBeenCalled();
    rememberHandledTouch(942, 10, 10);
    target.dispatchEvent(
      Object.assign(new Event('pointerdown', { bubbles: true }), {
        pointerId: 1,
        pointerType: 'mouse',
      })
    );
    expect(touchClick(target, 1, 'mouse').defaultPrevented).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('keeps explicit hardware, pen, keyboard and distant clicks independent of a handled touch', () => {
    const target = document.createElement('button'),
      run = vi.fn();
    target.addEventListener('click', run);
    document.body.append(target);
    rememberHandledTouch(943, 10, 10);
    const hardware = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1,
      clientX: 10,
      clientY: 10,
    });
    Object.defineProperties(hardware, {
      pointerId: { value: 1 },
      pointerType: { value: 'mouse' },
      sourceCapabilities: { value: { firesTouchEvents: false } },
    });
    target.dispatchEvent(hardware);
    touchClick(target, 1, 'pen');
    touchClick(target, 1, 'mouse', 0);
    const distant = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1,
      clientX: 100,
      clientY: 100,
    });
    Object.defineProperties(distant, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
    target.dispatchEvent(distant);
    expect(run).toHaveBeenCalledTimes(4);
    // None of the independent inputs should consume the pending touch guard.
    expect(touchClick(target, 943).defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledTimes(4);
  });
  it('consumes only the matching pointer and preserves another handled finger', () => {
    const target = document.createElement('button'),
      run = vi.fn();
    target.addEventListener('click', run);
    document.body.append(target);
    rememberHandledTouch(950, 10, 10);
    rememberHandledTouch(951, 10, 10);
    touchClick(target, 950);
    expect(run).not.toHaveBeenCalled();
    touchClick(target, 950);
    expect(run).toHaveBeenCalledTimes(1);
    touchClick(target, 951);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('clears an old identity on a fresh touch-down reusing that pointer ID', () => {
    const target = document.createElement('button'),
      run = vi.fn();
    target.addEventListener('click', run);
    document.body.append(target);
    rememberHandledTouch(960, 10, 10);
    const down = new Event('pointerdown', { bubbles: true });
    Object.defineProperties(down, { pointerType: { value: 'touch' }, pointerId: { value: 960 } });
    target.dispatchEvent(down);
    touchClick(target, 960);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
