import { describe, expect, it } from 'vitest';
import {
  ARRIVAL_BUDGET as budget,
  ARRIVAL_MISSION as config,
  arrivalMissionBudget,
} from '@/models/starship/ArrivalMission';
import { ARRIVAL_ORBIT as orbit } from '@/models/starship/ArrivalOrbit';
import { STANDARD_GRAVITY } from '@/models/starship/PlanetFlightConfig';

describe('Pioneer launch and landing budgets', () => {
  it('separates only after cutoff and accounts for the shroud and expendable adapter', () => {
    const ascent = Object.values(budget.ascent);
    expect(ascent.every((t, i) => i === 0 || t > ascent[i - 1])).toBe(true);
    expect(budget.ascent.firstCutoff).toBeCloseTo(160.62, 2);
    expect(budget.ascent.secondCutoff).toBeCloseTo(546.34, 2);
    expect(budget.ascent.parkingInsertion).toBeCloseTo(665.8, 1);
    expect(budget.launchKg).toBeCloseTo(2867662, 0);
    expect(budget.launchThrustToWeight).toBeGreaterThan(1);
    expect(budget.cruiseKg).toBe(12000);
    expect(budget.injectedKg).toBe(budget.cruiseKg + config.adapterKg);
    expect(budget.parkingKg - budget.tmiStartKg).toBeCloseTo(
      config.fairingKg + config.third.coastLossKg + config.third.restartKg
    );
  });

  it('uses one restart and reaches the departure energy with positive reserve', () => {
    const { third } = config;
    expect(budget.coastSeconds).toBe(3 * orbit.parkingPeriodS);
    expect(budget.tmiSeconds).toBeCloseTo(282, 0);
    expect(budget.tmiDeltaVMps - orbit.tmiDeltaVMps).toBeCloseTo(10, 0);
    const flow = third.thrustN / (third.ispSeconds * STANDARD_GRAVITY);
    expect((budget.insertionSeconds + budget.tmiSeconds) * flow + budget.residualKg).toBeCloseTo(
      third.propellantKg
    );
    expect(budget.residualKg).toBeGreaterThan(third.minimumReserveKg);
    for (const parkingOrbits of [1, 5])
      expect(() => arrivalMissionBudget(config, { ...orbit, parkingOrbits })).toThrow(/restart/);
    expect(() => arrivalMissionBudget({ ...config, adapterKg: 50000 })).toThrow(/S-IVB/);
  });

  it('keeps bus corrections separate from onboard capture and powered descent', () => {
    expect(budget.busResidualKg).toBeGreaterThan(0);
    expect(budget.arrivalKg).toBe(9925);
    expect(budget.captureSeconds).toBeCloseTo(56.8, 1);
    expect(budget.deorbitSeconds).toBeCloseTo(9.9, 1);
    expect(budget.entrySeconds).toBeCloseTo(412, 0);
    expect(budget.ignitionSpeedMps).toBeCloseTo(856, 0);
    expect(budget.terminalSeconds).toBeCloseTo(61, 0);
    expect(budget.peakThrustN).toBeLessThan(config.vehicle.thrustN);
    const { dryMass, fuelMass, ispSeconds } = config.vehicle;
    const dv = orbit.captureDeltaVMps + orbit.deorbitDeltaVMps + budget.terminalDeltaVMps;
    const mass = budget.arrivalKg * Math.exp(-dv / (STANDARD_GRAVITY * ispSeconds));
    expect(budget.remainingPropellantFraction).toBeCloseTo((mass - dryMass) / fuelMass, 8);
    expect(budget.remainingPropellantFraction).toBeCloseTo(0.29, 2);
    const largerMargin = arrivalMissionBudget({ ...config, terminalMarginFraction: 0.3 });
    expect(largerMargin.remainingPropellantFraction).toBeLessThan(budget.remainingPropellantFraction);
  });

  it('reports insufficient independent propulsion or terminal braking', () => {
    const bus = { ...config.bus, propellantKg: 100 };
    const vehicle = { ...config.vehicle, thrustN: 120000 };
    expect(() => arrivalMissionBudget({ ...config, bus })).toThrow(/bus propellant/);
    expect(() => arrivalMissionBudget({ ...config, vehicle })).toThrow(/terminal braking/);
  });
});
