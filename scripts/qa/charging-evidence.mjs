/** Verify the already recorded approach, even when the observer arrives after docking. */
export function chargingEvidence(
  before,
  after,
  pad,
  { speed = 2, tractionW = 2000, vehicleRadius = 1.8, dockGap = 0.4 } = {}
) {
  const distance = (after.motion?.odometer ?? NaN) - (before.motion?.odometer ?? NaN),
    charged = (after.chargedWh ?? 0) - (before.chargedWh ?? 0),
    position = after.motion?.position;
  const dockDistance = position ? Math.hypot(position.x - pad.x, position.z - pad.z) : NaN,
    expectedDockRadius = pad.radius + vehicleRadius + dockGap,
    expectedEnergy = before.energyWh - (distance * tractionW) / (3600 * speed) + charged,
    energyError = Math.abs(after.energyWh - expectedEnergy);
  const pass =
    [distance, charged, dockDistance, energyError, expectedDockRadius].every(Number.isFinite) &&
    distance > 0 &&
    charged >= 0 &&
    after.service?.phase === 'charging' &&
    Math.abs(dockDistance - expectedDockRadius) <= 0.02 &&
    energyError <= 1e-4;
  return { pass, distance, charged, dockDistance, expectedDockRadius, energyError, expectedEnergy };
}
