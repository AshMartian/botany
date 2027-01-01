/** Browser-side observation only: no store, pose, clock or balance writes. */
export async function installTelemetry(
  page,
  { allowAtlasTravel = false, allowSurfaceHandover = false, allowSourceImports = true } = {}
) {
  return page.evaluate(
    async ({ allowAtlasTravel, allowSurfaceHandover, allowSourceImports }) => {
      if (window.__lateAudit?.scene === window.scene) return window.__lateAudit?.capabilities;
      window.__lateAudit?.disposeAtlasGuard?.();
      const Vector3 = window.scene.activeCamera.position.constructor;
      const forbidden = [];
      const trustedAtlasTransfers = [];
      const started = performance.now();
      window.__lateForbiddenCalls = forbidden;
      for (const [name, fn] of Object.entries(window.__GAME_DEBUG__ ?? {}))
        if (typeof fn === 'function' && !name.startsWith('get'))
          window.__GAME_DEBUG__[name] = () => {
            forbidden.push(name);
            throw new Error('Developer mutation prohibited in paid playtest: ' + name);
          };
      // Only the actual service instance receives an asynchronous flight lease.
      // Mock-free legacy pages retain the synchronous click guard below.
      let personalShip = null,
        worldManager = null,
        playerStore = null;
      if (allowSourceImports) {
        try {
          const [shipModule, worldModule, playerModule] = await Promise.all([
            import('/src/services/PersonalStarship.ts'),
            import('/src/models/terrain/WorldManager.ts'),
            import('/src/stores/playerStore.ts'),
          ]);
          personalShip = shipModule.getPersonalStarship(window.scene);
          worldManager = worldModule.default;
          playerStore = playerModule.usePlayerStore();
        } catch {
          // Older revisions do not expose a personal shuttle service.
        }
      }
      // Optional diagnostic for a retained orbital fixture on a source build. The
      // ship streams terrain below itself, never a scenario-selected coordinate.
      let planet = null;
      if (allowSurfaceHandover && personalShip)
        planet = await import('/src/models/starship/PlanetFlight.ts');
      let surfaceCommand = null;
      const recordSurfaceCommand = (event) => {
        const b = event.target instanceof Element ? event.target.closest('button') : null;
        if (!event.isTrusted || !b?.isConnected || b.disabled) return;
        const label = b.textContent.trim();
        if (
          !(b.matches('.flight-plan .plan-action') && label === 'Begin deorbit') &&
          !(b.matches('.flight-hud button') && label === 'Autoland')
        )
          return;
        const s = window.__colonyStores().get('personal-starship');
        if (s?.piloting && !s.landed && s.flight && personalShip.current())
          surfaceCommand = {
            label,
            expires: performance.now() + 900000,
            flight: s.flightElapsedSeconds,
          };
      };
      const nativeSurface = (point, owner) => {
        if (
          !planet ||
          !surfaceCommand ||
          performance.now() > surfaceCommand.expires ||
          owner !== personalShip.current ||
          !personalShip.current() ||
          !finitePoint(point) ||
          point.y !== 0
        )
          return false;
        const s = window.__colonyStores().get('personal-starship');
        if (
          !s?.piloting ||
          s.landed ||
          !s.busy ||
          !s.flight ||
          !s.flightEnvironment ||
          !s.flightGeographicAnchor ||
          !(s.flightElapsedSeconds >= surfaceCommand.flight)
        )
          return false;
        const stack = new Error().stack;
        if (
          !stack
            ?.split('\n')
            .some(
              (line) =>
                line.includes('prepareSurface') &&
                line.includes('/src/services/PersonalStarship.ts')
            )
        )
          return false;
        const e = s.flightEnvironment,
          radial = planet.localPositionToPlanet(s.flight.position, e);
        const address = planet.planetVectorToAddress(radial, s.flightGeographicAnchor, e.planet);
        return Math.hypot(point.x - address.x, point.z - address.z) < 1e-6;
      };
      let atlasTicket = null;
      let flightLease = null;
      let arrivalCandidate = null;
      let arrivalLease = null;
      let restoreTravel = () => {};
      let restoreTeleport = () => {};
      const finitePoint = (point) =>
        point &&
        [point.x, point.y, point.z].every(
          (value) => typeof value === 'number' && Number.isFinite(value)
        );
      const samePoint = (a, b) =>
        finitePoint(a) && finitePoint(b) && a.x === b.x && a.y === b.y && a.z === b.z;
      const activeTicket = () => {
        const ticket = atlasTicket;
        return ticket &&
          ticket.event.isTrusted &&
          ticket.event.currentTarget === ticket.button &&
          (ticket.event.eventPhase === Event.AT_TARGET ||
            ticket.event.eventPhase === Event.BUBBLING_PHASE)
          ? ticket
          : null;
      };
      const captureAtlasClick = (event) => {
        const arrivalButton =
          event.target instanceof Element
            ? event.target.closest('.orbital-map[data-arrival="true"] .primary-action')
            : null;
        if (
          event.isTrusted &&
          arrivalButton instanceof HTMLButtonElement &&
          arrivalButton.isConnected &&
          !arrivalButton.disabled &&
          arrivalButton.textContent.trim() === 'Land here'
        ) {
          const ship = window.__colonyStores?.().get('personal-starship');
          if (ship?.replacementPending && ship.selectingLanding && personalShip?.current?.())
            arrivalCandidate = { event, button: arrivalButton };
        }
        const button =
          event.target instanceof Element
            ? event.target.closest('.orbital-map .transfer-action')
            : null;
        if (
          !event.isTrusted ||
          !(button instanceof HTMLButtonElement) ||
          button.disabled ||
          !button.isConnected
        )
          return;
        const ticket = (atlasTicket = { event, button });
        const expire = () => {
          if (atlasTicket === ticket) atlasTicket = null;
        };
        // Chrome runs capture-listener microtasks before the target listener. The
        // active event/currentTarget check permits the actual Vue button callback;
        // expiry after bubbling prevents parking a ticket for a later API call.
        queueMicrotask(() => {
          if (event.eventPhase === Event.NONE) expire();
        });
        setTimeout(expire, 0);
      };
      const finishAtlasClick = (event) => {
        if (arrivalCandidate?.event === event) {
          const ship = window.__colonyStores?.().get('personal-starship');
          const point = ship?.pendingDestination;
          if (
            ship?.replacementPending &&
            point &&
            Number.isFinite(point.x) &&
            Number.isFinite(point.z)
          )
            arrivalLease = {
              destination: { x: point.x, y: 0, z: point.z },
              expires: performance.now() + 180000,
            };
          arrivalCandidate = null;
        }
        const ticket = atlasTicket;
        if (ticket?.event === event)
          queueMicrotask(() => {
            if (atlasTicket === ticket) atlasTicket = null;
          });
      };
      const disposeAtlasGuard = () => {
        atlasTicket = null;
        flightLease = null;
        arrivalCandidate = null;
        arrivalLease = null;
        restoreTravel();
        restoreTeleport();
        document.removeEventListener('click', recordSurfaceCommand, true);
        document.removeEventListener('click', captureAtlasClick, true);
        document.removeEventListener('click', finishAtlasClick);
      };
      if (allowAtlasTravel === true) {
        if (planet) document.addEventListener('click', recordSurfaceCommand, true);
        document.addEventListener('click', captureAtlasClick, true);
        document.addEventListener('click', finishAtlasClick);
      }
      if (personalShip && typeof personalShip.travel === 'function') {
        const originalTravel = personalShip.travel;
        const guardedTravel = function (point, ...args) {
          const destination = { x: point?.x, y: 0, z: point?.z };
          const foot = window.scene.getMeshByName?.('playerFoot_' + playerStore?.selfPlayerId);
          const original = foot && worldManager?.toGlobal(foot.position);
          if (
            !(
              allowAtlasTravel === true &&
              activeTicket() &&
              finitePoint(destination) &&
              finitePoint(original) &&
              !flightLease
            )
          ) {
            forbidden.push('starship.travel');
            throw new Error('Shuttle travel requires the active trusted atlas command');
          }
          atlasTicket = null;
          const lease = (flightLease = {
            destination,
            original: { x: original.x, y: original.y, z: original.z },
            expires: performance.now() + 90000,
            outboundUsed: false,
            outboundComplete: false,
            returnUsed: false,
          });
          const clear = () => {
            if (flightLease === lease) flightLease = null;
          };
          try {
            const result = Reflect.apply(originalTravel, this, [point, ...args]);
            Promise.resolve(result).then(clear, clear);
            return result;
          } catch (error) {
            clear();
            throw error;
          }
        };
        personalShip.travel = guardedTravel;
        restoreTravel = () => {
          if (personalShip.travel === guardedTravel) personalShip.travel = originalTravel;
        };
      }
      if (typeof window.game?.teleportToVirtualPosition === 'function') {
        const original = window.game.teleportToVirtualPosition;
        const game = window.game;
        const guardedTeleport = function (...args) {
          const ticket = activeTicket();
          const point = args[0];
          const lease =
            flightLease && performance.now() <= flightLease.expires ? flightLease : null;
          const outbound = lease && !lease.outboundUsed && samePoint(point, lease.destination);
          const returning =
            lease &&
            lease.outboundComplete &&
            !lease.returnUsed &&
            samePoint(point, lease.original);
          const surface = nativeSurface(point, args[1]);
          const ship = window.__colonyStores?.().get('personal-starship');
          const stack = new Error().stack?.split('\n') ?? [];
          const arrival =
            arrivalLease &&
            performance.now() <= arrivalLease.expires &&
            personalShip?.current?.() &&
            args[1] === personalShip.current &&
            ship?.replacementPending &&
            !ship.arrivalSeen &&
            samePoint(point, arrivalLease.destination) &&
            samePoint(
              { x: ship.pendingDestination?.x, y: 0, z: ship.pendingDestination?.z },
              point
            ) &&
            stack.some(
              (line) =>
                line.includes('arriveAt') && line.includes('/src/services/PersonalStarship.ts')
            ) &&
            stack.some(
              (line) =>
                line.includes('startArrivalSequence') &&
                line.includes('/src/services/ArrivalSequence.ts')
            );
          if (
            !(
              allowAtlasTravel === true &&
              finitePoint(point) &&
              (ticket || outbound || returning || surface || arrival)
            )
          ) {
            forbidden.push('teleport');
            throw new Error('Teleport prohibited in paid walking playtest');
          }
          atlasTicket = null;
          if (arrival) arrivalLease = null;
          if (outbound) lease.outboundUsed = true;
          if (returning) lease.returnUsed = true;
          const receipt = {
            seconds: (performance.now() - started) / 1000,
            source: surface
              ? 'native-surface-handover'
              : arrival
                ? 'replacement-arrival'
                : 'trusted-atlas-click',
            ...(surface ? { command: surfaceCommand.label } : {}),
            isTrusted: true,
            trusted: true,
            destination: point ? { x: point.x, y: point.y, z: point.z } : null,
            outcome: 'pending',
            ...(lease ? { flightLeg: outbound ? 'outbound' : 'return' } : {}),
          };
          trustedAtlasTransfers.push(receipt);
          try {
            const result = Reflect.apply(original, this, args);
            Promise.resolve(result).then(
              (success) => {
                if (outbound) lease.outboundComplete = true;
                receipt.outcome = success === true ? 'succeeded' : 'failed';
                receipt.completedSeconds = (performance.now() - started) / 1000;
              },
              (error) => {
                if (outbound) lease.outboundComplete = true;
                receipt.outcome = 'rejected';
                receipt.error = String(error);
                receipt.completedSeconds = (performance.now() - started) / 1000;
              }
            );
            return result;
          } catch (error) {
            if (outbound) lease.outboundComplete = true;
            receipt.outcome = 'rejected';
            receipt.error = String(error);
            receipt.completedSeconds = (performance.now() - started) / 1000;
            throw error;
          }
        };
        game.teleportToVirtualPosition = guardedTeleport;
        restoreTeleport = () => {
          if (game.teleportToVirtualPosition === guardedTeleport)
            game.teleportToVirtualPosition = original;
        };
      }
      const scene = window.scene,
        engine = scene.getEngine(),
        gl = engine._gl,
        info = gl?.getExtension('WEBGL_debug_renderer_info');
      const a = (window.__lateAudit = {
        scene,
        started,
        frames: 0,
        movingFrames: 0,
        stationaryFrames: 0,
        maxStationaryWheelArc: 0,
        visibleMovingFrames: 0,
        wheelIntervals: 0,
        maxWheelError: 0,
        maxStraightSpeed: 0,
        resyncs: 0,
        excludedTurnIntervals: 0,
        excludedResyncIntervals: 0,
        contactSamples: 0,
        unloadedContacts: 0,
        maxContactError: 0,
        minContact: Infinity,
        maxContact: -Infinity,
        contactErrors: [],
        samples: [],
        capabilities: {
          webglVersion: engine.webGLVersion,
          renderer: info
            ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
            : gl?.getParameter(gl.RENDERER),
          browser: navigator.userAgent,
          width: engine.getRenderWidth(),
          height: engine.getRenderHeight(),
          videoHasAudio: false,
          sourceImportsAllowed: allowSourceImports,
          personalShuttleGuard: !!personalShip,
          calibratedPerformance: false,
        },
        forbiddenCalls: forbidden,
        trustedAtlasTransfers,
      });
      Object.defineProperty(a, 'disposeAtlasGuard', { value: disposeAtlasGuard });
      scene.onDisposeObservable?.addOnce(disposeAtlasGuard);
      const prior = new Map();
      let lastSample = 0;
      scene.onAfterRenderObservable.add(() => {
        a.frames++;
        const dt = engine.getDeltaTime() / 1000;
        if (document.hidden || dt <= 0 || dt > 0.25) return;
        for (const root of scene.transformNodes) {
          const m = root.metadata;
          if (!m?.isMobile || !m.renderedGlobalPosition || !root.isEnabled()) continue;
          const wheels = root.getChildMeshes().filter((w) => w.metadata?.roverWheel),
            p = prior.get(root.id),
            now = {
              x: m.renderedGlobalPosition.x,
              z: m.renderedGlobalPosition.z,
              heading: m.renderedHeading,
              odo: m.renderedOdometer,
              resync: m.renderResyncCount,
              wheels: wheels.map((w) => w.rotation.x),
            };
          const moved = p ? now.odo - p.odo : 0,
            visible = root
              .getChildMeshes()
              .some((w) => w.isVisible && w.isEnabled() && w.isInFrustum(scene.frustumPlanes));
          if (p && now.resync !== p.resync) {
            a.resyncs += now.resync - p.resync;
            a.excludedResyncIntervals++;
          } else if (p && moved > 1e-7) {
            a.movingFrames++;
            if (visible) a.visibleMovingFrames++;
            for (let i = 0; i < wheels.length; i++) {
              const error = Math.abs(
                Math.abs(now.wheels[i] - p.wheels[i]) *
                  (wheels[i].metadata.roverWheelRadius ?? 0.325) -
                  moved
              );
              a.maxWheelError = Math.max(a.maxWheelError, error);
              a.wheelIntervals++;
            }
            if (
              Math.abs(
                Math.atan2(Math.sin(now.heading - p.heading), Math.cos(now.heading - p.heading))
              ) <= 0.02
            )
              a.maxStraightSpeed = Math.max(
                a.maxStraightSpeed,
                Math.hypot(now.x - p.x, now.z - p.z) / dt
              );
            else a.excludedTurnIntervals++;
            if (visible)
              for (const w of wheels) {
                w.computeWorldMatrix(true);
                const c = w.getAbsolutePosition(),
                  g = window.terrainManager?.sampleHeightAtEngine(c.x, c.z)?.y;
                if (g === undefined) {
                  a.unloadedContacts++;
                  continue;
                }
                const axis = Vector3.TransformNormal(Vector3.Up(), w.getWorldMatrix()).normalize(),
                  residual =
                    c.y -
                    Math.sqrt(Math.max(0, 1 - axis.y * axis.y)) *
                      (w.metadata.roverWheelRadius ?? 0.325) -
                    g;
                a.contactSamples++;
                a.minContact = Math.min(a.minContact, residual);
                a.maxContact = Math.max(a.maxContact, residual);
                a.maxContactError = Math.max(a.maxContactError, Math.abs(residual));
                if (a.contactErrors.length < 100000) a.contactErrors.push(Math.abs(residual));
              }
          }
          if (p && now.resync === p.resync && Math.abs(moved) <= 1e-7) {
            a.stationaryFrames++;
            for (let i = 0; i < wheels.length; i++)
              a.maxStationaryWheelArc = Math.max(
                a.maxStationaryWheelArc,
                Math.abs(now.wheels[i] - p.wheels[i]) *
                  (wheels[i].metadata.roverWheelRadius ?? 0.325)
              );
          }
          prior.set(root.id, now);
          if (performance.now() - lastSample > 1000) {
            lastSample = performance.now();
            a.samples.push({
              seconds: (performance.now() - a.started) / 1000,
              id: root.id,
              position: { ...m.renderedGlobalPosition },
              odometer: m.renderedOdometer,
              speed: m.renderedSpeedMps,
              resync: m.renderResyncCount,
              pending: m.pendingVisualSeconds,
              visible,
            });
          }
        }
      });
      return a.capabilities;
    },
    {
      allowAtlasTravel: allowAtlasTravel === true,
      allowSurfaceHandover: allowSurfaceHandover === true,
      allowSourceImports: allowSourceImports === true,
    }
  );
}
export async function readTelemetry(page) {
  return page.evaluate(() => {
    const a = window.__lateAudit;
    if (!a) return null;
    const { scene, contactErrors, ...data } = a;
    const sorted = [...contactErrors].sort((x, y) => x - y);
    return {
      ...data,
      p95ContactError: sorted[Math.floor(sorted.length * 0.95)] ?? null,
      minContact: Number.isFinite(a.minContact) ? a.minContact : null,
      maxContact: Number.isFinite(a.maxContact) ? a.maxContact : null,
    };
  });
}
export function motionObservations(sessions) {
  const valid = sessions.filter(Boolean),
    moving = valid.reduce((n, s) => n + s.movingFrames, 0),
    contacts = valid.reduce((n, s) => n + s.contactSamples, 0),
    evidence = ['telemetry.json'];
  const result = (id, measured, pass, notes) => ({
    id,
    result: !measured ? 'unmeasured' : pass ? 'pass' : 'fail',
    ...(measured ? { evidence } : {}),
    notes,
  });
  return [
    result(
      'RV01',
      moving >= 120 &&
        valid.reduce((n, s) => n + (s.stationaryFrames ?? 0), 0) >= 120 &&
        valid.every((s) => s.wheelIntervals >= s.movingFrames * 6),
      valid.every((s) => s.maxWheelError <= 0.01 && (s.maxStationaryWheelArc ?? Infinity) <= 0.01),
      `Moving frames ${moving}; six wheels; max arc error ${Math.max(0, ...valid.map((s) => s.maxWheelError))} m`
    ),
    result(
      'RV02',
      moving >= 120,
      valid.every((s) => s.maxStraightSpeed <= 2.05),
      `Max straight frame speed ${Math.max(0, ...valid.map((s) => s.maxStraightSpeed))} m/s; turn/resync exclusions recorded`
    ),
    result(
      'RV03',
      moving >= 120,
      valid.every((s) => s.resyncs === 0),
      `Resync count ${valid.reduce((n, s) => n + s.resyncs, 0)}`
    ),
    result(
      'RV04',
      contacts >= 720,
      valid.every((s) => s.maxContactError <= 0.08),
      `Visible wheel samples ${contacts}; max signed-contact absolute residual ${Math.max(0, ...valid.map((s) => s.maxContactError))} m; unloaded samples excluded and counted`
    ),
  ];
}
