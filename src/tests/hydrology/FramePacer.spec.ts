import { describe, expect, it } from 'vitest';
import { FramePacer } from '../../prototypes/raisedLake/FramePacer';

describe('low-cost render cadence', () => {
  it('maintains thirty frames per second despite callback execution jitter', () => {
    const pacer = new FramePacer(30);
    const rendered: number[] = [];
    for (let frame = 0; frame < 600; frame++) {
      const now = frame * (1000 / 60) + ((frame * 7) % 11) * 0.6;
      if (pacer.shouldRender(now)) rendered.push(now);
    }
    expect(rendered.length).toBeGreaterThanOrEqual(298);
    expect(rendered.length).toBeLessThanOrEqual(301);
  });

  it('rebases after a long suspension without draining a backlog of render frames', () => {
    const pacer = new FramePacer(30);
    expect(pacer.shouldRender(0)).toBe(true);
    expect(pacer.shouldRender(10000)).toBe(true);
    for (let now = 10001; now < 10033; now++) expect(pacer.shouldRender(now)).toBe(false);
    expect(pacer.shouldRender(10034)).toBe(true);
  });

  it('caps sustained rendering under an unusually fast callback source', () => {
    const pacer = new FramePacer(30);
    let rendered = 0;
    for (let now = 0; now < 10000; now++) if (pacer.shouldRender(now)) rendered++;
    expect(rendered).toBe(300);
  });

  it('rejects invalid rates and ignores nonfinite timestamps without poisoning its clock', () => {
    expect(() => new FramePacer(0)).toThrow();
    const pacer = new FramePacer();
    expect(pacer.shouldRender(NaN)).toBe(false);
    expect(pacer.shouldRender(Infinity)).toBe(false);
    expect(pacer.shouldRender(0)).toBe(true);
    expect(pacer.shouldRender(34)).toBe(true);
  });
});
