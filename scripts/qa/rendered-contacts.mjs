/** Fixed before the rendered-mesh probe: same bound as the CPU-height RV04 gate. */
export const RENDERED_CONTACT_BOUND_M = 0.08;

export function summarizeRenderedContacts(rovers) {
  const bound = RENDERED_CONTACT_BOUND_M;
  const wheels = rovers.flatMap((r) => r.wheels);
  const valid = wheels.filter((w) => Number.isFinite(w.triangleResidual));
  const cpu = wheels.filter((w) => Number.isFinite(w.cpuResidual));
  const comparisons = wheels.filter((w) => Number.isFinite(w.heightDifference));
  const extrema = (values) => ({
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
    maxAbsolute: values.length ? Math.max(...values.map(Math.abs)) : null,
  });
  const triangle = extrema(valid.map((w) => w.triangleResidual));
  const complete =
    rovers.length > 0 &&
    rovers.every((r) => r.wheels.length === 6) &&
    valid.length === wheels.length;
  return {
    result: valid.some((w) => Math.abs(w.triangleResidual) > bound)
      ? 'fail'
      : complete
        ? 'pass'
        : 'unmeasured',
    boundM: bound,
    coordinateFrame: 'Babylon engine scene coordinates',
    scope:
      'Single observation of loaded terrain triangles; does not establish temporal or camera-occlusion coverage.',
    rovers: rovers.length,
    expectedWheels: rovers.length * 6,
    observedWheels: wheels.length,
    triangleLoaded: valid.length,
    triangleNull: wheels.length - valid.length,
    cpuLoaded: cpu.length,
    cpuNull: wheels.length - cpu.length,
    triangleResidual: triangle,
    cpuResidual: extrema(cpu.map((w) => w.cpuResidual)),
    triangleMinusCpuHeight: extrema(comparisons.map((w) => w.heightDifference)),
  };
}

/**
 * Read actual wheel transforms and exact indexed terrain-triangle intersections.
 * No store actions, authoritative clocks, camera/pose changes or balance writes.
 */
export async function readRenderedContacts(page) {
  const observation = await page.evaluate(async () => {
    const { pickWorldRay } = await import('/src/models/terrain/TerrainRayPicker.ts');
    const scene = window.scene;
    if (!scene?.activeCamera) return { seconds: performance.now() / 1000, rovers: [] };
    const Vector3 = scene.activeCamera.position.constructor;
    const Ray = scene.activeCamera.getForwardRay(1).constructor;
    const rovers = [];
    for (const root of scene.transformNodes) {
      if (!root.metadata?.isMobile || !root.isEnabled()) continue;
      const wheels = [];
      for (const wheel of root.getChildMeshes().filter((w) => w.metadata?.roverWheel)) {
        wheel.computeWorldMatrix(true);
        const center = wheel.getAbsolutePosition();
        const axle = Vector3.TransformNormal(Vector3.Up(), wheel.getWorldMatrix()).normalize();
        const radius = wheel.metadata.roverWheelRadius ?? 0.325;
        const bottom = center.y - radius * Math.sqrt(Math.max(0, 1 - axle.y * axle.y));
        const ray = new Ray(
          new Vector3(center.x, center.y + 16, center.z),
          new Vector3(0, -1, 0),
          32
        );
        const hit = pickWorldRay(
          scene,
          ray,
          (mesh) => !!mesh.metadata?.isTerrainChunk && mesh.isEnabled() && mesh.isVisible
        );
        const triangleY =
          hit?.hit && hit.pickedPoint && Number.isFinite(hit.pickedPoint.y)
            ? hit.pickedPoint.y
            : null;
        const sampled = window.terrainManager?.sampleHeightAtEngine(center.x, center.z)?.y;
        const cpuY = Number.isFinite(sampled) ? sampled : null;
        wheels.push({
          id: wheel.id,
          center: { x: center.x, y: center.y, z: center.z },
          axle: { x: axle.x, y: axle.y, z: axle.z },
          radius,
          bottom,
          cpuY,
          triangleY,
          triangleMeshId: hit?.hit ? (hit.pickedMesh?.id ?? null) : null,
          triangleFaceId: hit?.hit ? hit.faceId : null,
          triangleResidual: triangleY === null ? null : bottom - triangleY,
          cpuResidual: cpuY === null ? null : bottom - cpuY,
          heightDifference: triangleY === null || cpuY === null ? null : triangleY - cpuY,
          inCameraFrustum:
            wheel.isVisible && wheel.isEnabled() && wheel.isInFrustum(scene.frustumPlanes),
          suspensionOffset: wheel.metadata.roverSuspensionOffset ?? null,
        });
      }
      rovers.push({
        id: root.id,
        renderedGlobalPosition: root.metadata.renderedGlobalPosition,
        wheels,
      });
    }
    return { seconds: performance.now() / 1000, frame: scene.getFrameId(), rovers };
  });
  return { ...observation, summary: summarizeRenderedContacts(observation.rovers) };
}
