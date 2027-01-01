import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  CubeTexture, type FresnelParameters, NullEngine, Scene, type StandardMaterial,
  type TransformNode, Vector3, VertexBuffer,
} from '@babylonjs/core';
import { ARRIVAL_TIMES as t, arrivalFrameAt } from '@/models/starship/ArrivalTimeline';
import { createArrivalStage, playArrivalCinematic } from '@/services/ArrivalCinematic';
import { createArrivalVehicle } from '@/services/ArrivalVehicle';

let engine: NullEngine;
beforeEach(() => {
  const context = new Proxy({ measureText: () => ({ width: 50 }) } as Record<string, unknown>, {
    get: (target, key) => target[String(key)] ?? (() => undefined),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.spyOn(CubeTexture, 'CreateFromPrefilteredData').mockImplementation(
    (_, scene) => new CubeTexture('', scene)
  );
  engine = new NullEngine();
});
afterEach(() => {
  engine.dispose();
  vi.restoreAllMocks();
});

const point = (node: TransformNode, y = 0) =>
  Vector3.TransformCoordinates(new Vector3(0, y, 0), node.computeWorldMatrix(true));

it('confines the additive glow to the limb and draws solar paths behind both globes', () => {
  const scene = new Scene(engine);
  const stage = createArrivalStage(scene);
  stage.show(42, 'launch');
  // Mirror the StandardMaterial shader. Opacity Fresnel is added to base
  // alpha, while emissive Fresnel multiplies the emitted colour.
  const factor = (f: FresnelParameters, cosine: number) => {
    const t = Math.min(1, (f.bias + cosine) ** f.power);
    return f.leftColor.toLuminance() * (1 - t) + f.rightColor.toLuminance() * t;
  };
  const bounds = (name: string) => {
    const mesh = scene.getMeshByName(name)!;
    mesh.computeWorldMatrix(true);
    return mesh.getBoundingInfo().boundingBox;
  };
  for (const body of ['earth', 'mars']) {
    const haze = scene.getMaterialByName(body + '-haze') as StandardMaterial;
    const glow = (cosine: number) =>
      (haze.alpha + factor(haze.opacityFresnelParameters!, cosine)) *
      factor(haze.emissiveFresnelParameters!, cosine);
    expect(haze.fogEnabled).toBe(false);
    expect(glow(1)).toBeCloseTo(0);
    expect(glow(0.9)).toBeLessThan(0.05);
    expect(glow(0.25)).toBeGreaterThan(0.1);
    expect(Math.max(...Array.from({ length: 101 }, (_, i) => glow(i / 100)))).toBeLessThan(0.22);
    const farSide = bounds(body + '-limb').maximumWorld.z;
    for (const line of ['Earth orbit', 'Mars orbit', 'Future trajectory', 'Flown trajectory'])
      expect(bounds(line).minimumWorld.z).toBeGreaterThan(farSide);
  }
});

it('keeps the three complete parking revolutions in the wide shot', () => {
  const scene = new Scene(engine);
  const stage = createArrivalStage(scene);
  const dot = scene.getMeshByName('Orbit position')!;
  let sweep = 0;
  let previous = Vector3.Zero();
  for (let i = 0; i <= 48; i++) {
    const time = t.parkingChart + 0.1 + (t.tmi - t.parkingChart - 0.2) * i / 48;
    stage.show(time, 'launch');
    expect(dot.isEnabled() && scene.getMeshByName('Parking orbit')!.isEnabled()).toBe(true);
    const { x, y } = dot.position;
    if (i) sweep += Math.atan2(previous.x * y - previous.y * x, previous.x * x + previous.y * y);
    previous.copyFrom(dot.position);
  }
  expect(sweep).toBeCloseTo(6 * Math.PI, 8);
});

it('marks the planets in AU while keeping both enlarged globes clear of the entire shuttle', () => {
  const scene = new Scene(engine);
  const stage = createArrivalStage(scene);
  const ship = stage.vehicle.ship.root;
  stage.show(t.departure, 'launch');
  // The shuttle and attached bus keep their scale and rotate only about Z
  // during the transfer, so a projected enclosing circle covers every pose.
  const start = point(ship, 4.6);
  let radius = 0;
  for (const mesh of ship.getChildMeshes()) {
    if (!mesh.isEnabled() || mesh.metadata?.exhaust) continue;
    const world = mesh.computeWorldMatrix(true);
    const vertices = mesh.getVerticesData(VertexBuffer.PositionKind)!;
    for (let i = 0; i < vertices.length; i += 3) {
      const p = Vector3.TransformCoordinates(Vector3.FromArray(vertices, i), world);
      radius = Math.max(radius, Math.hypot(p.x - start.x, p.y - start.y));
    }
  }
  expect(radius).toBeGreaterThan(9);
  for (let i = 0; i <= 60; i++) {
    const { transfer } = stage.show(t.coast + (t.intercept - t.coast) * i / 60, 'launch');
    const centre = point(ship, 4.6);
    expect(centre.x).toBeCloseTo(transfer.ship.x * 100, 3);
    expect(centre.y).toBeCloseTo(transfer.ship.y * 100, 3);
    for (const [body, name] of [['earth', 'Earth'], ['mars', 'Mars']] as const) {
      const dot = scene.getMeshByName(name + ' position')!;
      const line = scene.getMeshByName(name + ' leader')!;
      expect(dot.isEnabled() && line.isEnabled()).toBe(true);
      expect(dot.position.x).toBeCloseTo(transfer[body].x * 100);
      expect(dot.position.y).toBeCloseTo(transfer[body].y * 100);
      expect(dot.position.z).toBeLessThan(centre.z);
      const world = line.computeWorldMatrix(true);
      const vertices = line.getVerticesData(VertexBuffer.PositionKind)!;
      const end = Vector3.TransformCoordinates(Vector3.FromArray(vertices, 3), world);
      const globe = scene.getTransformNodeByName('arrival-' + body)!;
      expect(end.x).toBeCloseTo(globe.position.x);
      expect(end.y).toBeCloseTo(globe.position.y);
      const distance = Math.hypot(globe.position.x - centre.x, globe.position.y - centre.y);
      expect(distance - radius - globe.scaling.x * 1.005).toBeGreaterThan(2);
    }
  }
});

it('separates in world space with positive clearance before each restart, even after a skipped frame', () => {
  const scene = new Scene(engine);
  const { rocket, ship, pose } = createArrivalVehicle(scene);
  const sample = (time: number) => pose(time, arrivalFrameAt(time));
  for (const [i, separation, ignition] of [
    [0, t.firstSeparation, t.secondStart],
    [1, t.secondSeparation, t.thirdStart],
  ]) {
    const dropped = rocket.stages[i];
    const nozzle = rocket.stages[i + 1];
    sample(separation - 0.001);
    const old = point(dropped);
    sample(separation);
    expect(dropped.parent).toBeNull();
    expect(Vector3.Distance(old, point(dropped))).toBeLessThan(0.001);
    sample(ignition - 0.01);
    const gap = point(nozzle, i === 0 ? 0.3 : 1.1).subtract(point(dropped, i === 0 ? 43 : 32.4));
    expect(Vector3.Dot(gap, rocket.root.getDirection(Vector3.Up()))).toBeGreaterThan(8);
    const expected = point(dropped);
    sample(separation - 1);
    sample(ignition - 0.01);
    expect(Vector3.Distance(point(dropped), expected)).toBeLessThan(0.001);
  }
  sample(t.fairingRelease);
  expect(rocket.fairing.every((half) => half.parent === null)).toBe(true);
  sample(t.tmi);
  expect(ship.root.parent).toBe(rocket.shipMount);
  const mount = point(ship.root);
  sample(t.shipRelease);
  expect(ship.root.parent).toBeNull();
  expect(Vector3.Distance(mount, point(ship.root))).toBeLessThan(0.001);
  expect(rocket.cruiseBus.parent).toBe(ship.root);
  sample(t.coast);
  sample(t.busRelease);
  expect(rocket.cruiseBus.parent).toBeNull();
  expect(rocket.cruiseBus.scaling.x).toBeCloseTo(1);
  sample(0);
  expect(rocket.interstage.parent).toBe(rocket.stages[1]);
  expect(rocket.fairing[0].parent).toBe(rocket.stages[2]);
  expect(ship.root.parent).toBe(rocket.shipMount);
});

it('draws the flown route, holds capture at survey, then presents a windward belly and upright gear', () => {
  const scene = new Scene(engine);
  const stage = createArrivalStage(scene);
  const ship = stage.vehicle.ship.root;
  const half = stage.show(42, 'launch');
  const route = scene.getMeshByName('Flown trajectory')!;
  expect(route.subMeshes[0].indexCount).toBe(route.getTotalIndices() / 2);
  expect(scene.getMeshByName('Future trajectory')!.getTotalIndices()).toBeGreaterThan(0);
  expect(scene.getMeshByName('Earth position')!.position.x).toBeCloseTo(half.transfer.earth.x * 100);
  expect(scene.getMeshByName('Mars position')!.position.y).toBeCloseTo(half.transfer.mars.y * 100);
  expect(scene.meshes.some((m) => m.metadata?.exhaust && m.isEnabled())).toBe(false);
  const burn = stage.show(t.insertion + 0.5, 'launch');
  const heading = burn.local!.headingRad;
  const velocity = new Vector3(Math.cos(heading), Math.sin(heading), 0);
  const nose = () => Vector3.TransformNormal(Vector3.Up(), ship.computeWorldMatrix(true));
  expect(Vector3.Dot(nose(), velocity)).toBeCloseTo(-1);
  expect(stage.show(500, 'launch').burn).toBeNull();
  const bound = point(ship);
  expect(stage.show(0, 'entry').burn).toBe('deorbit');
  expect(Vector3.Distance(bound, point(ship))).toBeLessThan(0.001);
  stage.show(t.entry + 3, 'entry');
  expect(scene.getMeshByName('arrival-heating')!.isEnabled()).toBe(true);
  const ventral = Vector3.TransformNormal(new Vector3(0, 0, -1), ship.computeWorldMatrix(true));
  expect(ventral.x).toBeGreaterThan(0);
  expect(ventral.y).toBeLessThan(0);
  const fin = scene.getTransformNodeByName('pioneer-folding-wing-1')!;
  expect(fin.rotation.z).toBeCloseTo(0);
  stage.show(t.end, 'entry');
  expect(scene.getMeshByName('arrival-heating')!.isEnabled()).toBe(false);
  expect(nose().y).toBeCloseTo(1);
  expect(fin.rotation.z).toBeLessThan(-0.1);
});

it.each(['finish', 'skip'])('pauses hidden playback, then cleans up its own loop on %s', async (mode) => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const started = vi.spyOn(engine, 'runRenderLoop').mockImplementation(() => undefined);
  const stopped = vi.spyOn(engine, 'stopRenderLoop');
  const abort = new AbortController();
  const gameplay = new Scene(engine);
  const captions: string[] = [];
  const finished = playArrivalCinematic(engine, {
    signal: abort.signal,
    onPhase: (_, detail) => captions.push(detail),
  });
  const next = started.mock.calls[0][0];
  const movie = engine.scenes.find((scene) => scene !== gameplay)!;
  vi.spyOn(movie, 'isReady').mockReturnValue(true);
  const render = vi.spyOn(movie, 'render').mockImplementation(() => undefined);
  next();
  visibility.mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  now += 60000;
  next();
  expect(render).toHaveBeenCalledOnce();
  visibility.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  next();
  const frames = 4 * (mode === 'finish' ? t.survey : t.secondSeparation);
  for (let i = 0; i < frames; i++) {
    now += 250;
    next();
  }
  if (mode === 'skip') abort.abort();
  await finished;
  expect(render).toHaveBeenCalledTimes(frames + 2);
  if (mode === 'finish') {
    expect(captions.at(-1)).toBe(arrivalFrameAt(t.survey, 'launch').detail);
    expect(captions.filter((line) => line.includes('elapsed'))).toHaveLength(9);
  }
  expect(stopped).toHaveBeenCalledWith(next);
  expect(movie.isDisposed).toBe(true);
  expect(engine.scenes).toEqual([gameplay]);
});

it('plots true orbital positions and keeps the entire enlarged symbol outside each limb', () => {
  const scene = new Scene(engine);
  const stage = createArrivalStage(scene);
  const { rocket, ship } = stage.vehicle;
  const dot = scene.getMeshByName('Orbit position')!;
  const pointer = scene.getMeshByName('Craft pointer')!;
  const vertex = Vector3.Zero();
  for (const time of [t.parkingChart, 21.4, 23.7, 26.99, 55, 55.1, 56.99, 57, 58.4, 59.9, 59.999]) {
    const frame = stage.show(time, time < t.survey ? 'launch' : 'entry');
    const orbit = frame.local!;
    const earth = orbit.body === 'earth';
    const planet = scene.getTransformNodeByName('arrival-' + orbit.body)!;
    const radius = planet.scaling.x;
    expect(dot.isEnabled()).toBe(true);
    expect(dot.position.x).toBeCloseTo(orbit.ship.x * radius);
    expect(dot.position.y).toBeCloseTo(orbit.ship.y * radius);
    const dotRadius = dot.getBoundingInfo().boundingBox.extendSize.x * dot.scaling.x;
    const limb = scene.getMeshByName(orbit.body + '-limb')!;
    const edge = radius * limb.getBoundingInfo().boundingBox.extendSize.x;
    expect(Math.hypot(dot.position.x, dot.position.y) - dotRadius).toBeGreaterThan(edge);
    if (time <= t.survey) {
      const height = stage.camera.orthoTop! - stage.camera.orthoBottom!;
      expect(2 * dotRadius * 390 / height).toBeGreaterThan(4);
    }
    const body = earth ? rocket.root : ship.root;
    const symbol = point(body, earth ? 90 : 4.6);
    const end = Vector3.TransformCoordinates(Vector3.Right(), pointer.computeWorldMatrix(true));
    expect(end.x).toBeCloseTo(symbol.x, 3);
    expect(end.y).toBeCloseTo(symbol.y, 3);

    // The projection on the radial axis bounds entire triangles, including edges.
    const radial = new Vector3(orbit.ship.x, orbit.ship.y, 0).normalize();
    let closest = Infinity;
    for (const mesh of body.getChildMeshes()) {
      if (!mesh.isEnabled() || mesh.metadata?.exhaust) continue;
      const points = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      const world = mesh.computeWorldMatrix(true);
      for (let i = 0; i < points.length; i += 3) {
        Vector3.TransformCoordinatesFromFloatsToRef(points[i], points[i + 1], points[i + 2], world, vertex);
        closest = Math.min(closest, Vector3.Dot(vertex, radial));
      }
    }
    expect(Number.isFinite(closest)).toBe(true);
    expect(closest).toBeGreaterThan(radius * (earth ? 1.011 : 1.006));
  }
  stage.show(t.entry, 'entry');
  expect(dot.isEnabled()).toBe(false);
});

it('traces ascent, escape and arrival at their true orbital positions and velocity headings', () => {
  const scene = new Scene(engine);
  const stage = createArrivalStage(scene);
  const dot = scene.getMeshByName('Orbit position')!;
  const heading = scene.getMeshByName('Velocity heading')!;
  const { rocket, ship } = stage.vehicle;
  for (const [name, start, end] of [
    ['Ascent', t.ascentChart, t.parking],
    ['Escape', t.escapeChart, t.departure],
    ['Approach', t.approach, t.busRelease],
  ] as const) {
    const trail = scene.getMeshByName(name + ' flown')!;
    const forecast = scene.getMeshByName(name + ' forecast')!;
    let previous = 0;
    for (const f of [0.05, 0.5, 0.995]) {
      const { local } = stage.show(start + f * (end - start), 'launch');
      const orbit = local!;
      const radius = scene.getTransformNodeByName('arrival-' + orbit.body)!.scaling.x;
      const limb = radius * (orbit.body === 'earth' ? 1.011 : 1.006);
      expect(dot.isEnabled() && heading.isEnabled()).toBe(true);
      expect(rocket.root.isEnabled() || ship.root.isEnabled()).toBe(false);
      expect(dot.position.x).toBeCloseTo(orbit.ship.x * radius);
      expect(dot.position.y).toBeCloseTo(orbit.ship.y * radius);
      const axis = Vector3.TransformNormal(Vector3.Right(), heading.computeWorldMatrix(true)).normalize();
      expect(axis.x).toBeCloseTo(Math.cos(orbit.headingRad));
      expect(axis.y).toBeCloseTo(Math.sin(orbit.headingRad));
      for (const mesh of [dot, heading]) {
        const points = mesh.getVerticesData(VertexBuffer.PositionKind)!;
        const world = mesh.computeWorldMatrix(true);
        let closest = Infinity;
        for (let i = 0; i < points.length; i += 3) {
          const p = Vector3.TransformCoordinates(Vector3.FromArray(points, i), world);
          closest = Math.min(closest, Math.hypot(p.x, p.y));
        }
        expect(closest).toBeGreaterThan(limb);
      }
      expect(forecast.isEnabled() && trail.isEnabled()).toBe(true);
      const count = trail.subMeshes[0].indexCount;
      expect(count).toBeGreaterThan(previous);
      expect(count).toBeLessThan(trail.getTotalIndices());
      previous = count;
    }
    stage.show(end, 'launch');
    expect(forecast.isEnabled() || trail.isEnabled() || heading.isEnabled()).toBe(false);
    expect(ship.root.isEnabled()).toBe(true);
  }
  stage.show(t.escapeChart - 0.3, 'launch');
  expect(scene.getTransformNodeByName('pioneer-wing-hinge-1')!.rotation.y).toBeCloseTo(0);
  expect(rocket.cruiseBus.parent).toBe(ship.root);
});
