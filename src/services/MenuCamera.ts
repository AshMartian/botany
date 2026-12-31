import type { Camera } from '@babylonjs/core';

/** Center the lens on the unobstructed band above a narrow-screen drawer.
 * Keep the full viewport, native picking and world-space camera pose intact. */
export function frameMenuCamera(camera: Camera, top: number, bottom: number) {
  const shift = 1 - (top + bottom) / innerHeight;
  const observer = camera.onProjectionMatrixChangedObservable.add(() => {
    // Apply again on engine resize and lens changes. Preserve any horizontal shift.
    const projection = camera.getProjectionMatrix();
    const m = projection.m;
    projection.setRowFromFloats(2, m[8], shift * m[11], m[10], m[11]);
  });
  camera.getProjectionMatrix(true);
  return () => {
    observer.remove();
    if (!camera.isDisposed()) camera.getProjectionMatrix(true);
  };
}
