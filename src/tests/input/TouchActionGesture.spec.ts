import { afterEach, describe, expect, it, vi } from 'vitest';
import { TouchActionGesture } from '@/views/gui/TouchActionGesture';
const instances: TouchActionGesture[] = [];
function createGesture() {
  const gesture = new TouchActionGesture();
  instances.push(gesture);
  return gesture;
}
afterEach(() => {
  for (const gesture of instances.splice(0)) gesture.dispose();
  vi.restoreAllMocks();
});
function pointer(id: number, target: EventTarget, x = 10, y = 10, type = 'touch') {
  return {
    pointerId: id,
    pointerType: type,
    isPrimary: id === 1,
    currentTarget: target,
    clientX: x,
    clientY: y,
    preventDefault: vi.fn(),
  } as unknown as PointerEvent;
}
function click(target: EventTarget, detail = 1) {
  return { currentTarget: target, detail, preventDefault: vi.fn() } as unknown as MouseEvent;
}
describe('independent touch world actions', () => {
  it('starts a held nonprimary pointer immediately, stops on movement and never executes again on release', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      start = vi.fn(),
      stop = vi.fn(),
      release = vi.fn();
    gesture.hold(pointer(2, target), 'F', start, stop);
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    gesture.move(pointer(2, target, 25));
    expect(stop).toHaveBeenCalledTimes(1);
    gesture.end(pointer(2, target), 'F', release);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
  });
  it('ends a held pointer at window release even if its source has been removed', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      stop = vi.fn();
    document.body.append(target);
    gesture.hold(pointer(702, target), 'F', () => target.remove(), stop);
    const up = Object.assign(new MouseEvent('pointerup'), { pointerId: 702, pointerType: 'touch' });
    window.dispatchEvent(up);
    expect(stop).toHaveBeenCalledTimes(1);
    gesture.dispose();
    expect(stop).toHaveBeenCalledTimes(1);
  });
  it('activates a nonprimary action pointer once and suppresses its compatibility click', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      run = vi.fn();
    gesture.start(pointer(2, target), 'F');
    gesture.end(pointer(2, target), 'F', run);
    gesture.click(click(target), run);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('tracks two action fingers independently when one is cancelled', () => {
    const gesture = createGesture(),
      f = document.createElement('button'),
      e = document.createElement('button'),
      runF = vi.fn(),
      runE = vi.fn();
    gesture.start(pointer(2, f), 'F');
    gesture.start(pointer(3, e), 'E');
    gesture.cancel(pointer(2, f));
    gesture.end(pointer(3, e), 'E', runE);
    gesture.end(pointer(2, f), 'F', runF);
    expect(runF).not.toHaveBeenCalled();
    expect(runE).toHaveBeenCalledTimes(1);
  });
  it('never turns a moved pointer returning to its origin into an action or a ghost click', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      run = vi.fn();
    gesture.start(pointer(2, target), 'F');
    gesture.move(pointer(2, target, 25));
    gesture.end(pointer(2, target), 'F', run);
    gesture.click(click(target), run);
    expect(run).not.toHaveBeenCalled();
  });
  it('rejects a changed target token between touch down and release', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      run = vi.fn();
    gesture.start(pointer(2, target), 'F:old');
    gesture.end(pointer(2, target), 'F:new', run);
    expect(run).not.toHaveBeenCalled();
  });
  it('preserves keyboard activation and a separate mouse pointer after touch', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      run = vi.fn();
    gesture.start(pointer(2, target), 'F');
    gesture.cancel(pointer(2, target));
    gesture.click(click(target, 0), run);
    gesture.start(pointer(5, target, 10, 10, 'mouse'), 'F');
    gesture.click(click(target), run);
    expect(run).toHaveBeenCalledTimes(2);
  });
  it('cancels pending touches and their late compatibility clicks on blur', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      run = vi.fn();
    gesture.start(pointer(2, target), 'F');
    window.dispatchEvent(new Event('blur'));
    gesture.end(pointer(2, target), 'F', run);
    gesture.click(click(target), run);
    expect(run).not.toHaveBeenCalled();
    gesture.start(pointer(3, target), 'F');
    gesture.end(pointer(3, target), 'F', run);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('cancels pending touches when the document becomes hidden', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      run = vi.fn();
    gesture.start(pointer(2, target), 'F');
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    gesture.end(pointer(2, target), 'F', run);
    expect(run).not.toHaveBeenCalled();
  });
  it('tolerates refused pointer capture and keeps ordinary same-button releases', () => {
    const gesture = createGesture(),
      target = document.createElement('button'),
      run = vi.fn();
    target.setPointerCapture = () => {
      throw Error('Capture refused');
    };
    expect(() => gesture.start(pointer(2, target), 'F')).not.toThrow();
    gesture.end(pointer(2, target), 'F', run);
    expect(run).toHaveBeenCalledTimes(1);
  });
  it('suppresses a compatibility click retargeted to a newly exposed sibling button', () => {
    const gesture = createGesture(),
      title = document.createElement('button'),
      newButton = document.createElement('button'),
      expand = vi.fn(),
      unexpected = vi.fn();
    gesture.start(pointer(2, title), 'title');
    gesture.end(pointer(2, title), 'title', expand);
    gesture.click(click(newButton), unexpected);
    expect(expand).toHaveBeenCalledTimes(1);
    expect(unexpected).not.toHaveBeenCalled();
  });
});
