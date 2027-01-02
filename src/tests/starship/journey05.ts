// Prepared Journey 05 command sample at 93.1695 s. The live survey finished
// between samples, so both tests start a real plan from this recorded quote.
export function journey05Departure() {
  return {
    geo: { x: 816, z: 6304 },
    anchor: { x: 163.6246173744684, y: 2930.937437604402, z: 0 },
    frameRadius: 32930.9374376044,
    waypoint: { x: 6821, z: 3756 },
    target: { x: 6829, z: 3756, y: 232.86256802439684 },
    flight: {
      position: { x: 6354.765772865203, y: 6622.310735633023, z: 0.00040134825362524406 },
      velocity: { x: 293.17200145051345, y: -50.71051734518117, z: 1.9005231704357783e-5 },
      yaw: 1.57079626196868,
      pitch: 1.4124893612685485,
      roll: 0,
      angularVelocity: { x: -4.122288272583439e-32, y: -3.586831338737537e-80, z: 0 },
      fuel: 0.4541459605705361,
      throttle: 0,
    },
  };
}
