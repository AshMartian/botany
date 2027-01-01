/** SI physics; legacy atlas coordinates remain dimensionless save addresses. */
export interface PlanetProfile {
  id: string;
  radius: number;
  surfaceGravity: number;
  atmosphere: { surfaceDensity: number; scaleHeight: number; top: number };
  addressWidth: number;
  addressHeight: number;
  /** Optional physical metres per native scene unit; otherwise derived from circumference. */
  sceneMetresPerUnit?: number;
}
export interface VehicleProfile {
  dryMass: number;
  fuelMass: number;
  thrustN: number;
  ispSeconds: number;
  referenceArea: number;
  dragCoefficient: number;
  liftCoefficient: number;
  reserveFraction: number;
  reserveVelocityFactor: number;
  reserveTerminalDeltaV: number;
  orbitAltitudeFactor: number;
}
export const STANDARD_GRAVITY = 9.80665;
export const COMPRESSED_MARS: PlanetProfile = {
  id: 'compressed-mars-v1',
  radius: 30000,
  surfaceGravity: 3.71,
  atmosphere: { surfaceDensity: 0.02, scaleHeight: 1500, top: 6000 },
  addressWidth: 18432,
  addressHeight: 9216,
};
export const REAL_MARS: PlanetProfile = {
  id: 'mars-si-v1',
  radius: 3389500,
  surfaceGravity: 3.71,
  atmosphere: { surfaceDensity: 0.02, scaleHeight: 11100, top: 120000 },
  addressWidth: 18432,
  addressHeight: 9216,
};
export const PIONEER_VEHICLE: VehicleProfile = {
  dryMass: 2500,
  fuelMass: 7500,
  thrustN: 180000,
  ispSeconds: 90,
  referenceArea: 12,
  dragCoefficient: 0.8,
  liftCoefficient: 0.25,
  reserveFraction: 0.1,
  reserveVelocityFactor: 1.2,
  reserveTerminalDeltaV: 20,
  orbitAltitudeFactor: 1.2,
};
export const REAL_MARS_VEHICLE: VehicleProfile = { ...PIONEER_VEHICLE, ispSeconds: 340 };
/** Select both profiles here. Existing airborne saves retain their recorded profile. */
export const DEFAULT_FLIGHT_PROFILE = { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE };
export const gravitationalParameter = (p: PlanetProfile) => p.surfaceGravity * p.radius * p.radius;
export const fullThrottleMassFlow = (v: VehicleProfile) =>
  v.thrustN / (v.ispSeconds * STANDARD_GRAVITY);
export const vehicleMass = (fuel: number, v: VehicleProfile) =>
  v.dryMass + Math.max(0, Math.min(1, fuel)) * v.fuelMass;

export const FLIGHT_PREDICTION = {
  displayMaxSeconds: 900,
  displayRefreshMs: 1000,
  maxSeconds: 1800,
  integrationStep: 0.25,
  maxPoints: 513,
  defaultSeconds: 300,
  outputStep: 0.5,
} as const;

export const FLIGHT_MANEUVER = {
  altitudeTolerance: 50,
  radialSpeedTolerance: 2,
  eccentricityTolerance: 0.025,
  entryPeriapsisFactor: 0.3,
} as const;

/** Native scene distances and physical clearance are deliberately named separately. */
export const PIONEER_SURFACE_FLIGHT = Object.freeze({
  terrainTimeoutMs: 15000,
  retrySeconds: 3,
  fineRadiusScene: 240,
  rebaseDistanceScene: 100,
  stagingRelevanceScene: 180,
  prepareClearanceMetres: 1500,
  missingSupportWarningMetres: 30,
  finalValidationSeconds: 0.8,
  diversionRouteDistanceScene: 20,
  emergencySearchRadiusScene: 24,
  padLeaseRenewMs: 10000,
  settledSeconds: 0.4,
  gearDeployClearanceMetres: 120,
  gearFullClearanceMetres: 20,
  gearSlewPerSecond: 1.5,
  drillSeconds: 1.2,
});
