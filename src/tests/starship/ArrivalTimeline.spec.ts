import { describe, expect, it } from 'vitest';
import {
  ARRIVAL_DURATION,
  ARRIVAL_PHASES,
  arrivalEase,
  arrivalPhaseAt,
  arrivalProgress,
  transferPosition,
} from '@/models/starship/ArrivalTimeline';

describe('Pioneer arrival chronology', () => {
  it('covers the whole film without gaps, with separations before shuttle release', () => {
    let end = 0;
    for (const phase of ARRIVAL_PHASES) {
      expect(phase.start).toBe(end);
      expect(phase.end).toBeGreaterThan(phase.start);
      expect(arrivalPhaseAt(phase.start)).toBe(phase);
      expect(arrivalPhaseAt(phase.end - 0.001)).toBe(phase);
      end = phase.end;
    }
    expect(end).toBe(ARRIVAL_DURATION);
    expect(arrivalPhaseAt(9).title).toBe('S-IC separation');
    expect(arrivalPhaseAt(14).title).toBe('S-II separation');
    expect(arrivalPhaseAt(18).title).toBe('Pioneer, flying free');
    expect(arrivalPhaseAt(100)).toBe(ARRIVAL_PHASES.at(-1));
    expect(arrivalPhaseAt(-100)).toBe(ARRIVAL_PHASES[0]);
    expect(arrivalPhaseAt(NaN)).toBe(ARRIVAL_PHASES[0]);
  });

  it('keeps support deployment clamped and smooth at both ends', () => {
    expect(arrivalProgress(30, 36, 40)).toBe(0);
    expect(arrivalProgress(38, 36, 40)).toBe(0.5);
    expect(arrivalProgress(45, 36, 40)).toBe(1);
    expect(arrivalEase(-1)).toBe(0);
    expect(arrivalEase(0.5)).toBe(0.5);
    expect(arrivalEase(2)).toBe(1);
    expect(arrivalEase(0.01)).toBeLessThan(0.001);
    expect(arrivalEase(0.99)).toBeGreaterThan(0.999);
  });

  it('draws one continuous transfer from Earth to Mars without overshoot', () => {
    expect(transferPosition(-1)).toEqual(transferPosition(0));
    expect(transferPosition(2)).toEqual(transferPosition(1));
    expect(transferPosition(0)).toEqual({ x: -65, y: 0, z: 0 });
    expect(transferPosition(0.5)).toEqual({ x: 0, y: 46, z: 0 });
    expect(transferPosition(1).x).toBe(65);
    expect(transferPosition(1).y).toBeCloseTo(0);
    for (let i = 1; i <= 100; i++) {
      expect(transferPosition(i / 100).x).toBeGreaterThan(transferPosition((i - 1) / 100).x);
    }
  });
});
