import { describe, expect, it } from 'vitest';
import { ARRIVAL_BUDGET as budget } from '@/models/starship/ArrivalMission';
import { ARRIVAL_ORBIT as orbit } from '@/models/starship/ArrivalOrbit';
import {
  ARRIVAL_DURATION,
  ARRIVAL_PHASES,
  ARRIVAL_SURVEY_TIME,
  ARRIVAL_TIMES as t,
  arrivalEase,
  arrivalFrameAt,
  arrivalPhaseAt,
  arrivalProgress,
  transferPosition,
} from '@/models/starship/ArrivalTimeline';

describe('Pioneer arrival chronology', () => {
  it('covers the whole film and reaches a bound orbit before asking for a site', () => {
    let end = 0;
    for (const phase of ARRIVAL_PHASES) {
      expect(phase.start).toBe(end);
      expect(phase.end).toBeGreaterThan(phase.start);
      expect(arrivalPhaseAt(phase.start)).toBe(phase);
      expect(arrivalPhaseAt(phase.end - 0.001)).toBe(phase);
      end = phase.end;
    }
    expect(end).toBe(ARRIVAL_DURATION);
    expect(arrivalPhaseAt(t.firstSeparation).title).toBe('S-IC separation');
    expect(arrivalPhaseAt(t.secondSeparation).title).toBe('S-II separation');
    expect(arrivalPhaseAt(t.parking).id).toBe('parking');
    expect(arrivalPhaseAt(100)).toBe(ARRIVAL_PHASES.at(-1));
    expect(arrivalPhaseAt(-100)).toBe(ARRIVAL_PHASES[0]);
    expect(arrivalPhaseAt(NaN)).toBe(ARRIVAL_PHASES[0]);
    const held = arrivalFrameAt(ARRIVAL_SURVEY_TIME, 'launch');
    expect(held.phase.id).toBe('captured');
    expect(held.detail).toContain('Craft enlarged');
    expect(held.burn).toBeNull();
    expect(held.local).toEqual(arrivalFrameAt(t.orbitHold).local);
    expect(arrivalFrameAt(1000, 'launch')).toEqual(held);
    const confirmed = arrivalFrameAt(0, 'entry');
    expect(confirmed.local).toEqual(held.local);
    expect(confirmed.burn).toBe('deorbit');
    expect(confirmed.phase.id).toBe('deorbit');
    expect(confirmed.detail).toContain('Craft enlarged');
  });

  it('leaves a coast between stages and releases the shuttle only after injection', () => {
    const { ascent } = budget;
    for (const event of [
      'firstCutoff',
      'firstSeparation',
      'secondStart',
      'secondCutoff',
      'secondSeparation',
      'thirdStart',
    ] as const) {
      expect(arrivalFrameAt(t[event]).missionSeconds).toBeCloseTo(ascent[event], 8);
    }
    expect(arrivalFrameAt(t.liftoff).burn).toBe('sic');
    expect(arrivalFrameAt(t.firstSeparation).burn).toBeNull();
    expect(arrivalFrameAt(t.secondStart).burn).toBe('sii');
    expect(arrivalFrameAt(t.secondSeparation).burn).toBeNull();
    expect(arrivalFrameAt(t.thirdStart).burn).toBe('sivb');
    expect(arrivalFrameAt(t.parking).burn).toBeNull();
    expect(arrivalFrameAt(t.fairingRelease).phase.id).toBe('parking');
    expect(arrivalFrameAt(t.tmi).burn).toBe('tmi');
    expect(arrivalFrameAt(t.shipRelease).phase.id).toBe('escape');
    expect(arrivalFrameAt(t.shipRelease).burn).toBeNull();
    expect(arrivalFrameAt(t.busRelease).phase.id).toBe('approach');
    expect(arrivalFrameAt(t.busRelease).burn).toBeNull();
    expect(arrivalFrameAt(t.insertion).burn).toBe('insertion');
    expect(arrivalFrameAt(t.deorbitEnd).burn).toBeNull();
    expect(arrivalFrameAt(t.entry).burn).toBeNull();
  });

  it('shows all three circuits after the fairing close-up while Earth turns only about 66 degrees', () => {
    const start = arrivalFrameAt(t.parkingChart + 0.25);
    const finish = arrivalFrameAt(t.tmi - 0.25);
    expect(arrivalFrameAt(t.fairingRelease).detail).toContain('fairing');
    expect(start.missionSeconds).toBeCloseTo(arrivalFrameAt(t.parking).missionSeconds, 8);
    expect(finish.missionSeconds).toBeCloseTo(arrivalFrameAt(t.tmi).missionSeconds, 8);
    expect(finish.missionSeconds - start.missionSeconds).toBeCloseTo(3 * orbit.parkingPeriodS);
    let previous = start.local!.ship;
    let angle = 0;
    for (let i = 1; i <= 90; i++) {
      const time = t.parkingChart + 0.25 + ((t.tmi - t.parkingChart - 0.5) * i) / 90;
      const frame = arrivalFrameAt(time);
      const { ship, altitudeM } = frame.local!;
      angle += Math.atan2(
        previous.x * ship.y - previous.y * ship.x,
        previous.x * ship.x + previous.y * ship.y
      );
      previous = ship;
      expect(altitudeM).toBeCloseTo(185_000);
      if (i % 30) expect(frame.parkingOrbit).toBe(1 + Math.floor(i / 30));
      expect(frame.burn).toBeNull();
    }
    expect(angle).toBeCloseTo(6 * Math.PI, 9);
    expect(((finish.local!.spinRad - start.local!.spinRad) * 180) / Math.PI).toBeCloseTo(66.22);
    expect(start.detail).toContain('1/3');
    expect(start.detail).toContain('Craft enlarged');
    expect(arrivalFrameAt((t.parking + t.tmi) / 2).detail).toContain('2/3');
    expect(arrivalFrameAt(t.tmi - 0.01).detail).toContain('3/3');
  });

  it('seeks to the same chart poses, elapsed days and caption at 30, 60 and 120 fps', () => {
    const departure = arrivalFrameAt(t.departure);
    expect(departure.detail).toContain('Dots mark planets');
    expect(departure.transfer.ship).toEqual(departure.transfer.earth);
    expect(arrivalFrameAt(t.coast).transfer).toEqual(departure.transfer);
    const halfway = (t.coast + t.intercept) / 2;
    const expected = arrivalFrameAt(halfway);
    expect(expected.local).toBeNull();
    expect(expected.burn).toBeNull();
    expect(expected.transfer.ship).toEqual(transferPosition(0.5));
    expect(expected.detail).toContain('4 months elapsed');
    const injection = arrivalFrameAt((t.tmi + t.escape) / 2);
    expect(expected.missionSeconds - injection.missionSeconds).toBeCloseTo(orbit.transferTimeS / 2);
    for (const rate of [30, 60, 120]) {
      let frame = departure;
      for (let i = 1; i <= (halfway - t.departure) * rate; i++) {
        frame = arrivalFrameAt(t.departure + i / rate);
      }
      expect(frame).toEqual(expected);
    }
    const hit = arrivalFrameAt(t.intercept);
    expect(hit.transfer).toEqual(arrivalFrameAt(t.approach - 0.001).transfer);
    expect(hit.transfer.ship).toEqual(hit.transfer.mars);
    expect(hit.detail).toContain('8.5 months · 259 days');
    expect(hit.detail).toContain('Bodies and craft enlarged');
  });

  it('uses one monotonic mission clock with the local close-ups inside the transfer', () => {
    let previous = 0;
    for (let i = 0; i <= t.end * 10; i++) {
      const { missionSeconds } = arrivalFrameAt(i / 10);
      expect(missionSeconds).toBeGreaterThanOrEqual(previous);
      previous = missionSeconds;
    }
    const departure = arrivalFrameAt((t.tmi + t.escape) / 2).missionSeconds;
    const capture = arrivalFrameAt((t.insertion + t.captured) / 2).missionSeconds;
    const apoapsis = arrivalFrameAt((t.survey + t.deorbitEnd) / 2).missionSeconds;
    expect(capture - departure).toBeCloseTo(orbit.transferTimeS, 6);
    expect(apoapsis - capture).toBeCloseTo(orbit.capturePeriodS / 2, 6);
    expect(arrivalFrameAt(t.entry).missionSeconds - apoapsis).toBeCloseTo(orbit.toEntryTimeS, 6);
    expect(arrivalFrameAt(t.entry - 0.001).local!.altitudeM).toBeGreaterThan(orbit.entryAltitudeM);
  });

  it('keeps support deployment clamped and smooth at both ends', () => {
    expect(arrivalProgress(t.entry, t.landing, t.end)).toBe(0);
    expect(arrivalProgress((t.landing + t.end) / 2, t.landing, t.end)).toBe(0.5);
    expect(arrivalProgress(t.end + 1, t.landing, t.end)).toBe(1);
    expect(arrivalEase(-1)).toBe(0);
    expect(arrivalEase(0.5)).toBe(0.5);
    expect(arrivalEase(2)).toBe(1);
    expect(arrivalEase(0.01)).toBeLessThan(0.001);
    expect(arrivalEase(0.99)).toBeGreaterThan(0.999);
  });
});

it('holds each transfer trace for at least 1.5 seconds without moving the staging or survey gates', () => {
  for (const [start, end, id] of [
    [t.ascentChart, t.parking, 'ascent'],
    [t.escapeChart, t.departure, 'outbound'],
    [t.approach, t.busRelease, 'inbound'],
  ] as const) {
    expect(end - start).toBeGreaterThanOrEqual(1.5);
    const a = arrivalFrameAt(start);
    const b = arrivalFrameAt(end - 0.001);
    expect(a.phase.id).toBe(id);
    expect(b.phase.id).toBe(id);
    expect(a.local!.ship).not.toEqual(b.local!.ship);
    expect(a.missionSeconds).toBeLessThan(b.missionSeconds);
  }
  expect([t.firstSeparation, t.secondSeparation, t.shipRelease, t.busRelease]).toEqual([9, 14, 29.4, 51]);
  expect([t.insertion, t.survey, t.end]).toEqual([53, 57, 70]);
});
