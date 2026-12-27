/** Read-only route diagnosis on the running source build. Every trial uses copied
 * sites, motion and obstacle records; no simulation or gameplay action is called.
 */
export async function readPolarRouteDiagnostic(page, roverId) {
  if (typeof roverId !== 'string' || !roverId) throw Error('A rover ID is required');
  return page.evaluate(async (id) => {
    const [productionModule, buildingModule, registryModule, spatial, navigation, rover] =
      await Promise.all([
        import('/src/stores/productionStore.ts'),
        import('/src/stores/buildingStore.ts'),
        import('/src/models/building/BuildRegistry.ts'),
        import('/src/models/machines/Spatial.ts'),
        import('/src/models/machines/GroundNavigation.ts'),
        import('/src/services/RoverService.ts'),
      ]);
    const scene = window.scene;
    if (!scene) throw Error('No rendered scene');
    const copy = (value) => JSON.parse(JSON.stringify(value));
    const sites = copy(buildingModule.useBuildingStore().placedBuildings);
    const state = copy(productionModule.useProductionStore().data);
    const unit = state.units[id],
      site = sites.find((s) => s.id === id);
    if (!site || site.blueprintId !== 'hauler_01' || !unit?.motion)
      throw Error('Rover or committed motion unavailable: ' + id);
    const nav = rover.sceneGroundNavigation(scene);
    const origin = nav.engineOrigin,
      frame = nav.ground.frame;
    const project = (point) => ({ ...(frame ? frame.project(point) : point), y: point.y ?? 0 });
    const engineOrigin = project(origin);
    const engine = (point) => ({
      x: point.x - engineOrigin.x,
      y: point.y,
      z: point.z - engineOrigin.z,
    });
    const world = (s) => spatial.worldPosition(s, origin);
    const radius = (s) => registryModule.BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 2;
    const home = world(site),
      from = copy(unit.motion.position);
    const selectedId = unit.service?.padId ?? (unit.cargo ? unit.destinationId : unit.sourceId);
    const endpoint = sites.find((s) => s.id === selectedId);
    if (!endpoint) throw Error('Selected dock unavailable: ' + selectedId);
    const foundation = sites.find((s) => s.id === endpoint.foundationId);
    const dockSite =
      !unit.service && foundation?.blueprintId === 'terrain_pad_01' ? foundation : endpoint;
    const dockPosition = world(dockSite);
    const dock = { x: dockPosition.x, z: dockPosition.z, radius: radius(dockSite) };
    const residentIds = new Set(
      scene.transformNodes
        .filter((node) => node.metadata?.resident && node.isEnabled())
        .map((node) => node.id)
    );
    const buildings = sites
      .filter((other) => other.id !== id)
      .map((other) => {
        const moving = other.blueprintId === 'hauler_01';
        const point = moving
          ? (state.units[other.id]?.motion?.position ?? world(other))
          : world(other);
        return {
          id: other.id,
          x: point.x,
          z: point.z,
          radius: moving ? navigation.ROVER_DRIVE.radius : radius(other),
          kind: moving ? 'rover' : 'building',
          blueprintId: other.blueprintId,
        };
      });
    const actors = nav.ground.obstacles.map((obstacle) => ({
      ...obstacle,
      kind:
        obstacle.id === 'player'
          ? 'player'
          : residentIds.has(obstacle.id)
            ? 'resident'
            : 'resource',
    }));
    const obstacles = [...buildings, ...actors];
    const environment = {
      ...nav.ground,
      obstacles,
      bounds: { center: home, radius: navigation.ROVER_DRIVE.range },
    };
    const local = navigation.localGround(environment);
    const localFrom = project(from),
      localDock = project(dock),
      profile = environment.profile ?? navigation.ROVER_DRIVE;
    const gap = (a, b, r = 0) => Math.hypot(a.x - b.x, a.z - b.z) - r;
    const allObstacles = obstacles
      .map((obstacle) => {
        const metric = project(obstacle),
          exclusionRadius = obstacle.radius + profile.radius + profile.clearance;
        return {
          ...obstacle,
          metric,
          engine: engine(metric),
          exclusionRadius,
          roverGap: gap(metric, localFrom, exclusionRadius),
          dockCenterGap: gap(metric, localDock, exclusionRadius),
        };
      })
      .sort((a, b) => a.roverGap - b.roverGap);
    const variantSpecs = [
      ['current', () => true],
      ['noPlayer', (obstacle) => obstacle.kind !== 'player'],
      ['noResidents', (obstacle) => obstacle.kind !== 'resident'],
      ['staticOnly', (obstacle) => !['player', 'resident', 'rover'].includes(obstacle.kind)],
    ];
    const variants = {};
    for (const [name, include] of variantSpecs) {
      let terrainQueries = 0;
      const ground = {
        ...local,
        obstacles: local.obstacles.filter((_, index) => include(obstacles[index])),
        sample: (point) => {
          terrainQueries++;
          return local.sample(point);
        },
      };
      const angle = Math.atan2(localFrom.z - localDock.z, localFrom.x - localDock.x);
      const ringRadius = dock.radius + profile.radius + 0.4;
      const points = Array.from({ length: 12 }, (_, index) => {
        const a = angle + (index * Math.PI) / 6;
        return {
          index,
          x: localDock.x + Math.cos(a) * ringRadius,
          y: 0,
          z: localDock.z + Math.sin(a) * ringRadius,
        };
      }).sort((a, b) => gap(a, localFrom) - gap(b, localFrom));
      const budget = { remaining: navigation.ROVER_DRIVE.maxNodes };
      let unloaded = false,
        plan,
        selectedCandidate;
      const candidates = [];
      for (const point of points) {
        const sampled = ground.sample(point);
        const inBounds = gap(point, ground.bounds.center) <= ground.bounds.radius;
        const height = inBounds && sampled !== null && Number.isFinite(sampled) ? sampled : null;
        const clear = navigation.segmentClear(point, point, ground);
        const blocking = allObstacles
          .filter(
            (obstacle) =>
              include(obstacle) && gap(point, obstacle.metric, obstacle.exclusionRadius) < 0
          )
          .map((obstacle) => ({
            id: obstacle.id,
            kind: obstacle.kind,
            gap: gap(point, obstacle.metric, obstacle.exclusionRadius),
          }));
        let route;
        if (height !== null && !clear)
          route = {
            status: 'blocked',
            reason: 'Candidate footprint obstructed',
            points: [],
            length: 0,
          };
        else if (plan?.status === 'ready')
          route = {
            status: 'not-evaluated',
            reason: 'Planner already selected a nearer ready dock',
            points: [],
            length: 0,
          };
        else {
          route = navigation.planGroundRoute(
            copy(localFrom),
            { x: point.x, y: point.y, z: point.z },
            ground,
            budget
          );
          if (route.status === 'ready') {
            plan = route;
            selectedCandidate = point.index;
          }
          unloaded ||= route.status === 'unloaded';
        }
        candidates.push({
          index: point.index,
          metric: { x: point.x, y: height, z: point.z },
          engine: engine({ ...point, y: height }),
          height,
          inBounds,
          clear,
          blocking,
          directClear: navigation.segmentClear(localFrom, point, ground),
          route,
        });
      }
      plan ??= {
        status: unloaded ? 'unloaded' : 'blocked',
        points: [],
        length: 0,
        reason: unloaded
          ? 'Dock terrain not loaded · vehicle stopped'
          : 'Dock blocked · clear a loading approach',
      };
      variants[name] = {
        plan,
        selectedCandidate,
        obstacleCount: ground.obstacles.length,
        fromClear: navigation.segmentClear(localFrom, localFrom, ground),
        fromHeight: ground.sample(localFrom),
        terrainQueries,
        budgetRemaining: budget.remaining,
        candidates,
      };
    }
    // Independent parity check against the actual entry point, on copied input.
    const actualPlan = navigation.planDockRoute(copy(from), copy(dock), environment);
    const actualMetric = { ...actualPlan, points: actualPlan.points.map(project) };
    const segmentGap = (a, b, obstacle) => {
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const t = Math.max(
        0,
        Math.min(
          1,
          ((obstacle.metric.x - a.x) * dx + (obstacle.metric.z - a.z) * dz) /
            (dx * dx + dz * dz || 1)
        )
      );
      return gap({ x: a.x + dx * t, z: a.z + dz * t }, obstacle.metric, obstacle.exclusionRadius);
    };
    const terrainOnly = { ...local, obstacles: [] };
    const radial = [];
    for (const distance of [0.25, 0.5, 1, 2, 4])
      for (let bearing = 0; bearing < 16; bearing++) {
        const angle = (bearing * Math.PI) / 8;
        const point = {
          x: localFrom.x + Math.cos(angle) * distance,
          y: 0,
          z: localFrom.z + Math.sin(angle) * distance,
        };
        const blocking = allObstacles
          .map((obstacle) => ({
            id: obstacle.id,
            kind: obstacle.kind,
            gap: segmentGap(localFrom, point, obstacle),
          }))
          .filter((obstacle) => obstacle.gap < 0);
        const steps = Math.ceil(distance / 0.0625),
          intervals = [];
        let previous,
          maxGrade = 0,
          unloaded = false;
        for (let i = 0; i <= steps; i++) {
          const p = {
            x: localFrom.x + ((point.x - localFrom.x) * i) / steps,
            z: localFrom.z + ((point.z - localFrom.z) * i) / steps,
          };
          const y = local.sample(p),
            valid = y !== null && Number.isFinite(y);
          unloaded ||= !valid;
          if (previous && valid && previous.y !== null) {
            const length = distance / steps,
              grade = Math.abs(y - previous.y) / length;
            maxGrade = Math.max(maxGrade, grade);
            const tolerance = Math.max(
              0.00005,
              (0.005 * length) / navigation.ROVER_DRIVE.sampleStep
            );
            if (Math.abs(y - previous.y) > profile.maxGrade * length + tolerance)
              intervals.push({
                from: previous,
                to: { ...p, y },
                grade,
                allowedHeightChange: profile.maxGrade * length + tolerance,
              });
          }
          previous = { ...p, y: valid ? y : null };
        }
        radial.push({
          distance,
          bearing,
          metric: { ...point, y: local.sample(point) },
          engine: engine(point),
          clear: navigation.segmentClear(localFrom, point, local),
          terrainClear: navigation.segmentClear(localFrom, point, terrainOnly),
          blocking,
          maxGrade,
          unloaded,
          badIntervalCount: intervals.length,
          badIntervals: intervals.slice(0, 8),
        });
      }
    const grid = [];
    for (let iz = -8; iz <= 8; iz++)
      for (let ix = -8; ix <= 8; ix++) {
        const point = { x: localFrom.x + ix * 0.5, z: localFrom.z + iz * 0.5 };
        grid.push({
          ix,
          iz,
          ...point,
          y: local.sample(point),
          clear: navigation.segmentClear(point, point, local),
          blocking: allObstacles
            .filter((obstacle) => gap(point, obstacle.metric, obstacle.exclusionRadius) < 0)
            .map((obstacle) => obstacle.id),
        });
      }
    const plannerVariants = {};
    try {
      const response = await window.fetch('/src/models/machines/GroundNavigation.ts');
      if (!response.ok) throw Error('Could not read live planner source');
      const source = await response.text();
      if (!/const margin\s*=\s*14\b/.test(source))
        throw Error('Live planner margin14 signature unavailable');
      for (const spec of [
        { name: 'widerMargin', margin: 40, grid: 2 },
        { name: 'finerGrid', margin: 14, grid: 0.5 },
      ]) {
        let modified = source.replace(/const margin\s*=\s*14\b/, 'const margin = ' + spec.margin);
        if (spec.grid !== 2) {
          if (!/grid:\s*2\b/.test(modified))
            throw Error('Live planner grid2 signature unavailable');
          modified = modified.replace(/grid:\s*2\b/, 'grid: ' + spec.grid);
        }
        const bytes = new TextEncoder().encode(modified);
        const encoded = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
        const clone = await import('data:text/javascript;base64,' + btoa(encoded));
        const route = clone.planDockRoute(
          copy(localFrom),
          { ...localDock, radius: dock.radius },
          local
        );
        const edges = route.points
          .slice(1)
          .map((point, index) => ({
            from: route.points[index],
            to: point,
            clear: navigation.segmentClear(route.points[index], point, local),
          }));
        plannerVariants[spec.name] = {
          margin: spec.margin,
          grid: spec.grid,
          plan: route,
          edges,
          allEdgesValidated: route.status === 'ready' && edges.every((edge) => edge.clear),
        };
      }
    } catch (error) {
      plannerVariants.error = String(error);
    }
    const offsetTrials = [];
    if (
      actualPlan.status !== 'ready' &&
      !Object.values(plannerVariants).some((variant) => variant.plan?.status === 'ready')
    ) {
      const eligible = radial
        .filter((probe) => probe.clear && probe.distance <= 1)
        .sort((a, b) => gap(a.metric, localDock) - gap(b.metric, localDock));
      const chosen = [];
      for (const probe of eligible) {
        if (chosen.some((prior) => prior.bearing === probe.bearing)) continue;
        chosen.push(probe);
        if (chosen.length === 4) break;
      }
      for (const probe of chosen) {
        const route = navigation.planDockRoute(
          copy(probe.metric),
          { ...localDock, radius: dock.radius },
          local
        );
        offsetTrials.push({
          distance: probe.distance,
          bearing: probe.bearing,
          start: probe.metric,
          approachClear: probe.clear,
          plan: route,
          allEdgesValidated:
            route.status === 'ready' &&
            route.points
              .slice(1)
              .every((point, index) => navigation.segmentClear(route.points[index], point, local)),
        });
      }
    }
    return {
      version: 1,
      readOnly: true,
      roverId: id,
      chart: origin.chart ?? 'raster',
      frameId: frame?.id ?? null,
      status: unit.status,
      phase: unit.motion.phase,
      service: unit.service ?? null,
      cargo: unit.cargo ?? null,
      itemId: unit.itemId ?? null,
      sourceId: unit.sourceId ?? null,
      destinationId: unit.destinationId ?? null,
      selectedEndpointId: endpoint.id,
      dockSiteId: dockSite.id,
      dockRadius: dock.radius,
      origin: copy(origin),
      profile: copy(profile),
      from: { address: from, metric: localFrom, engine: engine(localFrom) },
      home: { address: home, metric: project(home), engine: engine(project(home)) },
      dock: { address: dock, metric: localDock, engine: engine(localDock) },
      allObstacles,
      actualPlan: actualMetric,
      variants,
      terrainProbes: {
        radial,
        grid: { spacing: 0.5, radius: 4, points: grid },
        plannerVariants,
        offsetTrials,
      },
    };
  }, roverId);
}
