/** Read-only source-build observer. Import once in the Node QA driver, then call
 * startRoverMotionObservation(page, { roverId }); stop returns serializable data.
 * It does not advance simulation, move the camera, fit batteries or grant cargo.
 */
export async function installRoverMotionObserver(options) {
  const { roverId, maxSamples = 12000 } = options;
  if (!roverId) throw Error('A rover ID is required');
  const productionModule = options.productionModule || '/src/stores/productionStore.ts';
  const worldModule = options.worldModule || '/src/models/terrain/WorldManager.ts';
  const navigationModule = options.navigationModule || '/src/services/RoverService.ts';
  const production = (await import(productionModule)).useProductionStore();
  const world = (await import(worldModule)).default;
  const navigation = (await import(navigationModule)).sceneGroundNavigation;
  const scene = window.scene;
  if (!scene) throw Error('No rendered scene');
  if (!window.__TERRAFORM_ROVER_QA__) window.__TERRAFORM_ROVER_QA__ = {};
  const registry = window.__TERRAFORM_ROVER_QA__;
  if (registry[roverId]) throw Error('A motion observer already exists for this rover');
  const output = {
    version: 2,
    roverId,
    samples: [],
    events: [],
    maxSamples,
    visibilityScope:
      'Enabled rover with a visible child in the scene active-mesh list; no pixel-occlusion claim',
  };
  let previousAvailability;
  let renderSequence = 0;
  const point = (p) => p && { x: p.x, y: p.y, z: p.z };
  const observer = scene.onAfterRenderObservable.add(() => {
    renderSequence++;
    if (output.samples.length >= maxSamples) return;
    const timeMs = performance.now(),
      root = scene.getTransformNodeByName(`placed_${roverId}_root`);
    const children = root?.getChildMeshes() ?? [];
    const inRenderList = children.some((mesh) => mesh.isVisible && scene.isActiveMesh(mesh));
    const available =
      !document.hidden && !!root?.isEnabled() && !!root?.metadata?.isMobile && inRenderList;
    if (available !== previousAvailability) {
      output.events.push({ timeMs, type: available ? 'visible' : 'not-rendered' });
      previousAvailability = available;
    }
    if (!available) return;
    const unit = production.data.units[roverId];
    if (!unit?.motion) return;
    root.computeWorldMatrix(true);
    const matrix = root.getWorldMatrix().m,
      meta = root.metadata;
    const navigationState = navigation(scene, false);
    const frame = navigationState.ground.frame;
    const origin = frame
      ? frame.project(navigationState.engineOrigin)
      : navigationState.engineOrigin;
    const motion = unit.motion,
      service = unit.service;
    const trace = meta.renderedTraceSample;
    const progress =
      trace && trace.duration > 0 ? Math.max(0, Math.min(1, trace.elapsed / trace.duration)) : null;
    const traceFrom = trace?.from,
      traceTo = trace?.to;
    const tracePose = (pose) =>
      pose && {
        position: point(pose.position),
        heading: pose.heading,
        speed: pose.speed,
        angularVelocity: pose.angularVelocity,
        odometer: pose.odometer,
        turnOdometer: pose.turnOdometer,
        time: pose.time,
      };
    // Relative coordinates avoid cancellation against accumulated mileage.
    // The reversed curve gives distance to the endpoint without subtracting it.
    const hermiteOffset = (arc, va, vb, t, duration) => {
      const u = 1 - t,
        t2 = t * t;
      return t2 * (1 + 2 * u) * arc + t * u * u * duration * va - t2 * u * duration * vb;
    };
    const completeTrace =
      progress !== null &&
      traceFrom?.position &&
      traceTo?.position &&
      [
        traceFrom.odometer,
        traceTo.odometer,
        traceFrom.speed,
        traceTo.speed,
        traceFrom.heading,
        traceTo.heading,
        traceFrom.angularVelocity,
        traceTo.angularVelocity,
        trace.timeScale,
      ].every(Number.isFinite);
    const scalar = (a, b, va, vb, stopSeconds, limit) => {
      if (stopSeconds !== undefined) {
        const direction = Math.sign(b - a),
          initial = va * direction;
        const calculatedStop = (2 * Math.abs(b - a)) / initial;
        const valid =
          Number.isFinite(stopSeconds) &&
          stopSeconds > 0 &&
          initial > 1e-9 &&
          Math.abs(vb) < 1e-9 &&
          calculatedStop <= trace.duration + 1e-9 &&
          Math.abs(stopSeconds - calculatedStop) <= 1e-9 &&
          initial / calculatedStop <= limit + 1e-6;
        if (!valid) return { valid: false, mode: 'invalid-stop-declaration' };
        const q = Math.max(0, Math.min(trace.elapsed, calculatedStop)),
          braking = initial / calculatedStop;
        return {
          valid: true,
          mode: 'analytic-stop-rest',
          value: a + direction * (initial * q - 0.5 * braking * q * q),
          displacement: direction * (initial * q - 0.5 * braking * q * q),
          remaining: direction * 0.5 * braking * (calculatedStop - q) ** 2,
          velocity: direction * Math.max(0, initial - braking * q),
        };
      }
      const p = progress,
        u = 1 - p,
        duration = trace.duration,
        arc = b - a;
      const displacement = hermiteOffset(arc, va, vb, p, duration);
      return {
        valid: true,
        mode: 'hermite',
        value: a + displacement,
        displacement,
        remaining: hermiteOffset(arc, vb, va, u, duration),
        velocity: (6 * p * u * arc) / duration + u * (1 - 3 * p) * va + p * (3 * p - 2) * vb,
      };
    };
    const linear = completeTrace
      ? scalar(
          traceFrom.odometer,
          traceTo.odometer,
          traceFrom.speed * trace.timeScale,
          traceTo.speed * trace.timeScale,
          trace.linearStopSeconds,
          options.deceleration ?? 1.5
        )
      : null;
    const angular = completeTrace
      ? scalar(
          traceFrom.heading,
          traceTo.heading,
          traceFrom.angularVelocity * trace.timeScale,
          traceTo.angularVelocity * trace.timeScale,
          trace.angularStopSeconds,
          options.angularAcceleration ?? Math.PI
        )
      : null;
    const declarationValid = completeTrace ? linear.valid && angular.valid : undefined;
    const span = completeTrace ? traceTo.odometer - traceFrom.odometer : 0;
    const fraction =
      declarationValid && span > 1e-12
        ? Math.max(
            0,
            Math.min(1, progress > 0.5 ? 1 - linear.remaining / span : linear.displacement / span)
          )
        : progress;
    const expectedPosition = declarationValid
      ? {
          x: traceFrom.position.x + (traceTo.position.x - traceFrom.position.x) * fraction,
          y: traceFrom.position.y + (traceTo.position.y - traceFrom.position.y) * fraction,
          z: traceFrom.position.z + (traceTo.position.z - traceFrom.position.z) * fraction,
        }
      : undefined;
    const expectedHeading = declarationValid ? angular.value : undefined;
    const deltaX = completeTrace ? traceTo.position.x - traceFrom.position.x : 0;
    const deltaZ = completeTrace ? traceTo.position.z - traceFrom.position.z : 0;
    const rawFraction =
      declarationValid && span > 1e-12
        ? progress > 0.5
          ? 1 - linear.remaining / span
          : linear.displacement / span
        : null;
    let fractionVelocity = declarationValid
      ? span > 1e-12
        ? linear.velocity / span
        : 1 / trace.duration
      : undefined;
    if (rawFraction !== null) {
      const atStart = linear.displacement === 0,
        atEnd = linear.remaining === 0;
      if (linear.displacement < 0 || linear.remaining < 0) fractionVelocity = 0;
      else if (progress === 1) {
        // Strict left derivative at the final endpoint.
        if ((atStart && fractionVelocity > 0) || (atEnd && fractionVelocity < 0))
          fractionVelocity = 0;
      } else if ((atStart && fractionVelocity < 0) || (atEnd && fractionVelocity > 0))
        fractionVelocity = 0;
    }
    const expectedVelocity = declarationValid
      ? { x: deltaX * fractionVelocity, z: deltaZ * fractionVelocity }
      : undefined;
    const expectedSpeed = declarationValid
      ? Math.hypot(expectedVelocity.x, expectedVelocity.z)
      : undefined;
    const expectedAngularVelocity = declarationValid ? angular.velocity : undefined;
    const wheels = children
      .filter((m) => m.metadata?.roverWheel)
      .map((m) => ({
        id: m.uniqueId,
        name: m.name,
        identity: 'mesh.uniqueId',
        side: Math.sign(m.position.x),
        spin: m.rotation.x,
        radius: m.metadata.roverWheelRadius,
        suspension: m.metadata.roverSuspensionOffset,
      }));
    output.samples.push({
      timeMs,
      renderSequence,
      frameSeconds: scene.getEngine().getDeltaTime() / 1000,
      instance: root.uniqueId,
      chart: world.terrainChart ?? 'raster',
      phase: motion.phase,
      target: point(motion.path[motion.waypoint]),
      status: unit.status,
      driveState: motion.driveState,
      committed: {
        position: point(motion.position),
        metricPosition: point(
          frame ? { ...frame.project(motion.position), y: motion.position.y } : motion.position
        ),
        heading: motion.heading,
        speed: motion.speed,
        angularVelocity: motion.angularVelocity,
        odometer: motion.odometer,
        turnOdometer: motion.turnOdometer,
      },
      render: {
        position: { x: matrix[12] + origin.x, y: matrix[13], z: matrix[14] + origin.z },
        heading: Math.atan2(matrix[8], matrix[10]),
        speed: meta.renderedSpeedMps,
        angularVelocity: meta.renderedAngularVelocity,
        odometer: meta.renderedOdometer,
        turnOdometer: meta.renderedTurnOdometer,
        traceTime: meta.renderedTraceTime,
        traceAvailable: !!completeTrace,
        expectedPosition: point(expectedPosition),
        expectedHeading,
        expectedSpeed,
        expectedVelocity,
        expectedScalarOdometerVelocity: declarationValid ? linear.velocity : undefined,
        referenceArcOffset: declarationValid ? linear.displacement : undefined,
        referenceArcRemaining: declarationValid ? linear.remaining : undefined,
        geometricFraction: fraction,
        geometricFractionVelocity: fractionVelocity,
        expectedAngularVelocity,
        trajectoryDeclarationValid: declarationValid,
        linearTrajectoryMode: linear?.mode,
        angularTrajectoryMode: angular?.mode,
        traceSample: trace
          ? {
              from: tracePose(traceFrom),
              to: tracePose(traceTo),
              elapsed: trace.elapsed,
              duration: trace.duration,
              timeScale: trace.timeScale,
              linearStopSeconds: trace.linearStopSeconds,
              angularStopSeconds: trace.angularStopSeconds,
            }
          : null,
        metricPosition: point(meta.renderedMetricPosition),
        globalPosition: point(meta.renderedGlobalPosition),
        emergencyStops: meta.renderedEmergencyStops,
        emergencyStop: meta.renderedEmergencyStop
          ? {
              time: meta.renderedEmergencyStop.time,
              speed: meta.renderedEmergencyStop.speed,
              angularVelocity: meta.renderedEmergencyStop.angularVelocity,
              reason: meta.renderedEmergencyStop.reason,
              position: point(meta.renderedEmergencyStop.position),
              legacy: meta.renderedEmergencyStop.legacy,
            }
          : null,
        replayUnderruns: meta.renderedReplayUnderruns,
        replayBuffering: meta.renderedReplayBuffering,
        replayState: meta.renderedReplayState,
        replayBufferSeconds: meta.renderedReplayBufferSeconds,
        resyncCount: meta.renderResyncCount,
        resyncReason: meta.renderResyncReason,
      },
      wheels,
      cargo: unit.cargo ? { itemId: unit.cargo.itemId, quantity: unit.cargo.quantity } : null,
      sourceId: unit.sourceId,
      destinationId: unit.destinationId,
      energyWh: unit.energyWh,
      service: service
        ? {
            phase: service.phase,
            padId: service.padId,
          }
        : null,
    });
  });
  registry[roverId] = {
    output,
    stop() {
      scene.onAfterRenderObservable.remove(observer);
      delete registry[roverId];
      return output;
    },
  };
  return { roverId, maxSamples };
}
export async function startRoverMotionObservation(page, options) {
  return page.evaluate(installRoverMotionObserver, options);
}
export async function stopRoverMotionObservation(page, roverId) {
  return page.evaluate((id) => {
    const observer = window.__TERRAFORM_ROVER_QA__?.[id];
    if (!observer) throw Error('No matching rover observer');
    return observer.stop();
  }, roverId);
}
const shortest = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
const finite = Number.isFinite;
const gate = (id, description, measured, pass) => ({
  id,
  description,
  result: !pass ? 'fail' : !measured ? 'unmeasured' : 'pass',
});
/** Limits must come from the tested runtime, not guessed from a previous release.
 * Gaps and model replacement boundaries never contribute passing continuity.
 */
export function scoreRoverMotion(observation, limits) {
  for (const key of [
    'maxSpeed',
    'maxAngularSpeed',
    'acceleration',
    'deceleration',
    'trackHalfWidth',
  ])
    if (!finite(limits?.[key]) || limits[key] <= 0)
      throw Error(`Missing positive runtime limit: ${key}`);
  const settings = {
    minSamples: 300,
    maxGapMs: 100,
    rateTolerance: 0.05,
    wheelArcTolerance: 0.01,
    tracePositionTolerance: 0.02,
    traceHeadingTolerance: 0.002,
    traceSpeedTolerance: 0.002,
    traceAngularVelocityTolerance: 0.002,
    ...limits,
  };
  const samples = observation.samples ?? [],
    intervals = [],
    gaps = [],
    boundaries = [];
  let maxYawRate = 0,
    maxAcceleration = 0,
    maxDeceleration = 0,
    maxSpeed = 0,
    totalTurn = 0,
    movingIntervals = 0,
    accelerationIntervals = 0,
    brakingIntervals = 0,
    turnIntervals = 0,
    unexpectedResyncs = 0,
    unexpectedReplayUnderruns = 0,
    unexpectedEmergencyStops = 0,
    maxWheelError = 0,
    maxMileageError = 0,
    physicalMileageIntervals = 0,
    wheelIntervals = 0,
    maxTracePositionError = 0,
    maxTraceHeadingError = 0,
    maxTraceSpeedError = 0,
    maxTraceAngularVelocityError = 0,
    traceVelocitySamples = 0,
    invalidTrajectoryDeclarations = 0,
    traceSamples = 0,
    maxAuthorityLag = 0;
  const wheelErrors = new Map();
  let mileageError = 0;
  const missingRateClock = [];
  let stableWheelIntervals = 0,
    legacyWheelDiagnosticIntervals = 0,
    maxClockDifferenceSeconds = 0;
  const stableWheels = (wheels) =>
    wheels?.length === 6 &&
    wheels.every((w) => w.identity === 'mesh.uniqueId' && finite(w.id)) &&
    new Set(wheels.map((w) => w.id)).size === 6;
  for (const s of samples) {
    if (s.render?.trajectoryDeclarationValid === false) invalidTrajectoryDeclarations++;
    if (finite(s.render?.speed)) maxSpeed = Math.max(maxSpeed, Math.abs(s.render.speed));
    if (s.render?.position && s.committed?.position)
      maxAuthorityLag = Math.max(
        maxAuthorityLag,
        Math.hypot(
          s.render.position.x - (s.committed.metricPosition ?? s.committed.position).x,
          s.render.position.z - (s.committed.metricPosition ?? s.committed.position).z
        )
      );
    if (
      s.render?.traceAvailable &&
      s.render?.position &&
      s.render?.expectedPosition &&
      finite(s.render.expectedHeading)
    ) {
      traceSamples++;
      if (
        finite(s.render.expectedSpeed) &&
        finite(s.render.expectedVelocity?.x) &&
        finite(s.render.expectedVelocity?.z) &&
        finite(s.render.speed) &&
        finite(s.render.expectedAngularVelocity) &&
        finite(s.render.angularVelocity)
      ) {
        traceVelocitySamples++;
        maxTraceSpeedError = Math.max(
          maxTraceSpeedError,
          Math.hypot(
            -Math.sin(s.render.heading) * s.render.speed - s.render.expectedVelocity.x,
            -Math.cos(s.render.heading) * s.render.speed - s.render.expectedVelocity.z
          )
        );
        maxTraceAngularVelocityError = Math.max(
          maxTraceAngularVelocityError,
          Math.abs(s.render.angularVelocity - s.render.expectedAngularVelocity)
        );
      }
      maxTracePositionError = Math.max(
        maxTracePositionError,
        Math.hypot(
          s.render.position.x - s.render.expectedPosition.x,
          s.render.position.z - s.render.expectedPosition.z
        )
      );
      maxTraceHeadingError = Math.max(
        maxTraceHeadingError,
        Math.abs(shortest(s.render.heading - s.render.expectedHeading))
      );
    }
  }
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i],
      wallDt = (b.timeMs - a.timeMs) / 1000;
    if (!(wallDt > 0) || wallDt * 1000 > settings.maxGapMs) {
      gaps.push({ index: i, milliseconds: wallDt * 1000 });
      wheelErrors.clear();
      mileageError = 0;
      continue;
    }
    if (a.instance !== b.instance || a.chart !== b.chart) {
      boundaries.push({ index: i, from: a.chart, to: b.chart });
      wheelErrors.clear();
      mileageError = 0;
      continue;
    }
    if (
      finite(a.renderSequence) &&
      finite(b.renderSequence) &&
      b.renderSequence - a.renderSequence !== 1
    ) {
      boundaries.push({
        index: i,
        kind: 'unsampled-render-frames',
        count: b.renderSequence - a.renderSequence - 1,
      });
      wheelErrors.clear();
      mileageError = 0;
      continue;
    }
    const dt = b.frameSeconds;
    if (!finite(dt) || dt <= 0) {
      missingRateClock.push(i);
      wheelErrors.clear();
      mileageError = 0;
      continue;
    }
    maxClockDifferenceSeconds = Math.max(maxClockDifferenceSeconds, Math.abs(dt - wallDt));
    if (b.render?.resyncCount > a.render?.resyncCount) unexpectedResyncs++;
    if (b.render?.replayUnderruns > a.render?.replayUnderruns)
      unexpectedReplayUnderruns += b.render.replayUnderruns - a.render.replayUnderruns;
    if (b.render?.emergencyStops > a.render?.emergencyStops) {
      const count = b.render.emergencyStops - a.render.emergencyStops;
      unexpectedEmergencyStops += count;
      boundaries.push({
        index: i,
        kind: 'emergency-stop',
        count,
        event: b.render.emergencyStop ?? null,
      });
    }
    if (
      !finite(a.render?.heading) ||
      !finite(b.render?.heading) ||
      !finite(a.render?.speed) ||
      !finite(b.render?.speed)
    )
      continue;
    const yaw = shortest(b.render.heading - a.render.heading),
      yawRate = Math.abs(yaw) / dt,
      accel = (b.render.speed - a.render.speed) / dt,
      metadataArc = b.render.odometer - a.render.odometer;
    const dx = b.render.position?.x - a.render.position?.x,
      dz = b.render.position?.z - a.render.position?.z;
    const distance = Math.hypot(dx, dz),
      middleHeading = a.render.heading + yaw / 2;
    const forward = dx * -Math.sin(middleHeading) + dz * -Math.cos(middleHeading);
    const arc = finite(distance) ? distance * (forward < 0 ? -1 : 1) : undefined;
    if (finite(arc) && finite(metadataArc)) {
      mileageError += metadataArc - arc;
      maxMileageError = Math.max(maxMileageError, Math.abs(mileageError));
      physicalMileageIntervals++;
    }
    maxYawRate = Math.max(maxYawRate, yawRate);
    totalTurn += Math.abs(yaw);
    maxAcceleration = Math.max(maxAcceleration, accel);
    maxDeceleration = Math.max(maxDeceleration, -accel);
    if (Math.abs(b.render.speed) > 0.02) movingIntervals++;
    if (accel > 0.02) accelerationIntervals++;
    if (accel < -0.02) brakingIntervals++;
    if (Math.abs(yaw) > 0.0001) turnIntervals++;
    intervals.push({ index: i, dt, wallDt, yawRate, acceleration: accel });
    const stableIdentity = stableWheels(a.wheels) && stableWheels(b.wheels);
    const legacyDiagnostic =
      (observation.version ?? 1) < 2 &&
      !stableIdentity &&
      a.wheels?.length === 6 &&
      b.wheels?.length === 6 &&
      b.wheels.every((w, j) => w.side === a.wheels[j].side);
    const before = stableIdentity ? new Map(a.wheels.map((w) => [w.id, w])) : null;
    if (finite(arc) && (stableIdentity || legacyDiagnostic))
      for (const [j, wheel] of b.wheels.entries()) {
        const old = stableIdentity ? before.get(wheel.id) : a.wheels[j];
        if (!old || !finite(wheel.radius) || !finite(wheel.spin) || ![-1, 1].includes(wheel.side))
          continue;
        const key = stableIdentity ? wheel.id : 'legacy-index-diagnostic:' + j;
        const actual = -(wheel.spin - old.spin) * wheel.radius;
        const expected = arc + wheel.side * yaw * settings.trackHalfWidth;
        const cumulative = (wheelErrors.get(key) ?? 0) + actual - expected;
        wheelErrors.set(key, cumulative);
        maxWheelError = Math.max(maxWheelError, Math.abs(cumulative));
        wheelIntervals++;
        if (stableIdentity) stableWheelIntervals++;
        else legacyWheelDiagnosticIntervals++;
      }
  }
  const enough =
    samples.length >= settings.minSamples && intervals.length >= settings.minSamples - 1;
  const gates = [
    gate(
      'MOTION01',
      'Continuous visible rendered sample coverage, including actual turning',
      enough &&
        totalTurn >= 0.5 &&
        gaps.length === 0 &&
        missingRateClock.length === 0 &&
        !boundaries.some((b) => b.kind === 'unsampled-render-frames'),
      true
    ),
    gate(
      'MOTION02',
      'No instantaneous heading flip: all continuous yaw deltas obey runtime rate',
      turnIntervals > 0,
      maxYawRate <= settings.maxAngularSpeed + settings.rateTolerance
    ),
    gate(
      'MOTION03',
      'Rendered speed, acceleration and braking obey runtime limits',
      movingIntervals > 0 && accelerationIntervals > 0 && brakingIntervals > 0,
      maxSpeed <= settings.maxSpeed + settings.rateTolerance &&
        maxAcceleration <= settings.acceleration + settings.rateTolerance &&
        maxDeceleration <= settings.deceleration + settings.rateTolerance
    ),
    gate(
      'MOTION04',
      'No unexpected replay resync, underrun or emergency stop during continuous visible travel',
      enough &&
        gaps.length === 0 &&
        missingRateClock.length === 0 &&
        !boundaries.some((b) => b.kind === 'unsampled-render-frames') &&
        samples.every(
          (s) =>
            finite(s.render?.resyncCount) &&
            finite(s.render?.replayUnderruns) &&
            finite(s.render?.emergencyStops)
        ),
      unexpectedResyncs === 0 && unexpectedReplayUnderruns === 0 && unexpectedEmergencyStops === 0
    ),
    gate(
      'MOTION05',
      'All six wheel arcs and mileage agree with measured body travel and turning',
      enough &&
        stableWheelIntervals === 6 * intervals.length &&
        physicalMileageIntervals === intervals.length &&
        turnIntervals > 0,
      maxWheelError <= settings.wheelArcTolerance && maxMileageError <= settings.wheelArcTolerance
    ),
    gate(
      'MOTION06',
      'Rendered pose and actual velocity match the declared replay trajectory',
      traceSamples >= settings.minSamples && traceVelocitySamples >= settings.minSamples,
      maxTracePositionError <= settings.tracePositionTolerance &&
        maxTraceHeadingError <= settings.traceHeadingTolerance &&
        maxTraceSpeedError <= settings.traceSpeedTolerance &&
        maxTraceAngularVelocityError <= settings.traceAngularVelocityTolerance &&
        invalidTrajectoryDeclarations === 0
    ),
  ];
  return {
    version: 2,
    clocks: {
      rate: 'recorded-engine-frameSeconds',
      gaps: 'after-render-performance.now',
      missingRateClockIndices: missingRateClock,
      maxClockDifferenceSeconds,
    },
    wheelIdentity: {
      qualifying: 'mesh.uniqueId',
      stableWheelIntervals,
      legacyIndexedDiagnosticOnly: legacyWheelDiagnosticIntervals > 0,
      legacyWheelDiagnosticIntervals,
    },
    scope:
      'Read-only rendered-motion sampling; contacts, funded delivery, chart persistence and physical devices require separate evidence.',
    status: gates.some((g) => g.result === 'fail')
      ? 'needs-attention'
      : gates.some((g) => g.result === 'unmeasured')
        ? 'partially-assessed'
        : 'assessed-gates-pass',
    assessed: {
      passed: gates.filter((g) => g.result === 'pass').length,
      failed: gates.filter((g) => g.result === 'fail').length,
      unmeasured: gates.filter((g) => g.result === 'unmeasured').length,
      total: gates.length,
    },
    gates,
    coverage: {
      phases: [...new Set(samples.map((s) => s.phase).filter(Boolean))],
      driveStates: [...new Set(samples.map((s) => s.driveState).filter(Boolean))],
      servicePhases: [...new Set(samples.map((s) => s.service?.phase).filter(Boolean))],
    },
    limits: settings,
    metrics: {
      samples: samples.length,
      continuousIntervals: intervals.length,
      movingIntervals,
      turnIntervals,
      totalTurn,
      maxYawRate,
      maxSpeed,
      maxAcceleration,
      maxDeceleration,
      unexpectedResyncs,
      unexpectedReplayUnderruns,
      unexpectedEmergencyStops,
      wheelIntervals,
      maxWheelError,
      maxMileageError,
      physicalMileageIntervals,
      traceSamples,
      traceVelocitySamples,
      invalidTrajectoryDeclarations,
      maxTraceSpeedError,
      maxTraceAngularVelocityError,
      maxTracePositionError,
      maxTraceHeadingError,
      maxAuthorityLag,
    },
    gaps,
    boundaries,
    unmeasured: [
      'Six-wheel terrain contact (separate named probes, existing 0.08 m tolerance)',
      'Paid cargo delivery and economy',
      'Travel/reload conservation',
      'Physical devices',
      ...(legacyWheelDiagnosticIntervals
        ? [
            'Legacy indexed wheel arcs are diagnostic only; stable unique mesh identity was not recorded',
          ]
        : []),
      ...(missingRateClock.length ? ['Missing recorded engine frame deltas'] : []),
      ...(samples.some((s) => s.service?.phase === 'to-pad') &&
      samples.some((s) => s.service?.phase === 'charging')
        ? []
        : ['Service return/charging transitions not fully observed']),
    ],
  };
}
