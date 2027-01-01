import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AbstractMesh,
  NullEngine,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { LANDING_FEET } from '@/models/starship/LandingContacts';
import {
  BUS_NOZZLES,
  PIONEER_MOUNT,
  PIONEER_NOZZLES,
  SATURN,
  SATURN_NOZZLES,
  type NozzleBank,
} from '@/models/starship/LaunchDimensions';
import { createSaturnV, type SaturnVModel } from '@/models/starship/SaturnVModel';
import { createStarship, type StarshipModel } from '@/models/starship/StarshipModel';

let engine: NullEngine, scene: Scene, rocket: SaturnVModel, ship: StarshipModel;
beforeEach(() => {
  const context = new Proxy({ measureText: () => ({ width: 50 }) } as Record<string, unknown>, {
    get: (target, key) => target[String(key)] ?? (() => undefined),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  engine = new NullEngine();
  scene = new Scene(engine);
  rocket = createSaturnV(scene);
  ship = createStarship(scene);
});
afterEach(() => {
  rocket.dispose();
  ship.dispose();
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});

// Boxes alone miss both the swept tip/liner interface and the open engine well.
function vertices(mesh: AbstractMesh) {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const matrix = mesh.computeWorldMatrix(true);
  const result: Vector3[] = [];
  for (let i = 0; i < positions.length; i += 3)
    result.push(Vector3.TransformCoordinates(Vector3.FromArray(positions, i), matrix));
  return result;
}

function solids(node: TransformNode, direct = false) {
  return node
    .getChildMeshes(direct)
    .filter((m) => m.isEnabled() && !m.metadata?.exhaust)
    .flatMap(vertices);
}
const radius = (p: Vector3) => Math.hypot(p.x, p.z);
const ys = (points: Vector3[]) => points.map((p) => p.y);

it('mates the barrel rims, annular adapter and payload within 1 mm', () => {
  rocket.attachShip(ship);
  const [first, second, third] = rocket.stages.map((s) => solids(s, true));
  const skirt = solids(rocket.interstage);
  // Use each joint's bearing radius. The outboard J-2 bells reach 3.425 m
  // inside the 5.05 m skirt, beyond the *next* stage's 3.3 m barrel radius.
  function checkRim(below: Vector3[], above: Vector3[], diameter: number) {
    const onWall = (p: Vector3) => Math.abs(radius(p) - diameter / 2) < 0.00001;
    const top = below.filter(onWall),
      bottom = above.filter(onWall);
    const jointY = Math.max(...ys(top));
    expect(jointY).toBeCloseTo(Math.min(...ys(bottom)), 4);
    const ring = top.filter((p) => Math.abs(p.y - jointY) < 0.001);
    expect(ring.length).toBeGreaterThanOrEqual(64);
    expect(ring.every((p) => bottom.some((q) => Vector3.Distance(p, q) < 0.001))).toBe(true);
  }
  checkRim(first, skirt, SATURN.barrelDiameter);
  checkRim(skirt, second, SATURN.barrelDiameter);
  checkRim(second, third, SATURN.upperDiameter);
  const skirtTop = Math.max(...ys(skirt));
  const nested = second.filter((p) => p.y < skirtTop - 0.001);
  expect(Math.min(...ys(nested))).toBeCloseTo(43.3, 4);
  expect(Math.max(...nested.map(radius))).toBeCloseTo(3.425, 4);
  expect(Math.min(...ys(third))).toBeCloseTo(71.1, 4);
  const busBase = vertices(scene.getMeshByName('pioneer-cruise-insulation')!);
  expect(Math.max(...ys(third))).toBeCloseTo(Math.min(...ys(busBase)), 4);
  const upper = vertices(scene.getMeshByName('pioneer-shuttle-thrust-ring')!);
  const lower = vertices(scene.getMeshByName('pioneer-cruise-bus-thrust-ring')!);
  const onFace = (p: Vector3) => Math.abs(p.y - SATURN.couplingY) < 0.001;
  const face = upper.filter(onFace);
  expect(face.length).toBeGreaterThan(40);
  const opposite = lower.filter(onFace);
  expect(face.every((p) => opposite.some((q) => Vector3.Distance(p, q) < 0.001))).toBe(true);
  const bells = solids(ship.root, true).filter((p) => p.y < SATURN.couplingY - 0.001);
  expect(bells.length).toBeGreaterThan(0);
  expect(Math.max(...bells.map(radius))).toBeLessThan(PIONEER_MOUNT.aperture - 0.05);
});

it('fits every folded payload vertex inside the liner and opens beyond the flight span', () => {
  rocket.attachShip(ship);
  const points = solids(ship.root);
  const profile = SATURN.fairing;
  const clearances = points.map((p) => {
    const i = profile.findIndex(([y]) => y >= p.y);
    if (i < 1) return -Infinity;
    const [a, ra] = profile[i - 1],
      [b, rb] = profile[i];
    // Inscribed radius of each 36-segment half shell.
    const inner = ra + ((rb - ra) * (p.y - a)) / (b - a) - SATURN.wall;
    return inner * Math.cos(Math.PI / 72) - radius(p);
  });
  expect(Math.min(...clearances)).toBeGreaterThan(0.25);
  expect(Math.max(...points.map(radius))).toBeLessThan(2.9);
  for (const t of [0, 0.2, 0.5, 0.75, 1]) {
    rocket.setFairingOpen(t);
    for (const [i, half] of rocket.fairing.entries()) {
      const sign = i === 0 ? -1 : 1;
      const shell = solids(half);
      expect(Math.min(...shell.map((p) => p.x * sign))).toBeGreaterThan(5.6 * t - 0.03);
      expect(shell.every((p) => p.y >= SATURN.deckY - 0.001 || radius(p) > 3.35)).toBe(true);
    }
  }
  ship.setWingFold(0);
  expect(Math.max(...solids(ship.root).map((p) => p.x))).toBeCloseTo(4.805, 4);
});

it('separates from a pitched and rolled parent without moving any release frame', () => {
  rocket.attachShip(ship);
  rocket.root.position.set(-26, 42, 320);
  rocket.root.rotationQuaternion = Quaternion.FromEulerAngles(1.56, 0.7, -2.1);
  rocket.setFairingOpen(1);
  const check = (nodes: readonly TransformNode[], detach: () => unknown) => {
    const before = nodes.map((node) => node.computeWorldMatrix(true).clone());
    detach();
    nodes.forEach((node, i) => {
      expect(node.parent).toBeNull();
      expect(node.rotationQuaternion).not.toBeNull();
      expect(node.computeWorldMatrix(true).equalsWithEpsilon(before[i], 0.0001)).toBe(true);
    });
  };
  check([rocket.stages[0]], () => rocket.releaseStage(0));
  check([rocket.interstage], () => rocket.releaseInterstage());
  check([rocket.stages[1]], () => rocket.releaseStage(1));
  check(rocket.fairing, () => rocket.releaseFairing());
  check([ship.root], () => rocket.releaseShip());
  const bus = rocket.cruiseBus;
  expect(bus.parent).toBe(ship.root);
  const prior = bus.computeWorldMatrix(true).getTranslation();
  ship.root.position.x += 20;
  expect(bus.computeWorldMatrix(true).getTranslation().x).toBeCloseTo(prior.x + 20, 4);
  check([bus], () => rocket.releaseCruiseBus());
  const free = bus.computeWorldMatrix(true).clone();
  ship.root.position.y += 20;
  rocket.root.setEnabled(false);
  expect(bus.computeWorldMatrix(true).equalsWithEpsilon(free, 0.0001)).toBe(true);
  expect(bus.isEnabled()).toBe(true);
});

it('anchors exhaust to each enabled nozzle and supports early centre cutoff', () => {
  rocket.attachShip(ship);
  const running = () => scene.meshes.filter((m) => m.isEnabled() && m.metadata?.exhaust);
  function bankAt(bank: NozzleBank, base: number) {
    const plasma = running().flatMap(vertices);
    expect(Math.max(...ys(plasma))).toBeCloseTo(base + bank.y, 4);
    const exits = plasma.filter((p) => Math.abs(p.y - base - bank.y) < 0.001);
    for (const [x, z] of bank.centres)
      expect(exits.some((p) => Math.hypot(p.x - x, p.z - z) < bank.diameter / 2)).toBe(true);
  }
  expect(running()).toHaveLength(0);
  for (const [i, bank] of SATURN_NOZZLES.entries()) {
    rocket.setThrust(0.5, i, 1);
    bankAt(bank, SATURN.stageY[i]);
    if (i === 2) break;
    rocket.setThrust(1, i, 2, false);
    expect(running()).toHaveLength(1);
    expect(
      Math.min(
        ...running()
          .flatMap(vertices)
          .filter((p) => Math.abs(p.y - SATURN.stageY[i] - bank.y) < 0.001)
          .map(radius)
      )
    ).toBeGreaterThan(1);
  }
  rocket.setThrust(0);
  rocket.releaseShip();
  rocket.setCruiseThrust(1);
  bankAt(BUS_NOZZLES, SATURN.busY);
  rocket.releaseCruiseBus();
  expect(running()).toHaveLength(0);
  ship.setThrust(0.4);
  bankAt(PIONEER_NOZZLES, SATURN.couplingY - PIONEER_MOUNT.socketY);
  ship.setThrust(0);
  expect(running()).toHaveLength(0);
});

it('retains flight tips, stair endpoint and all three landing contacts after a fold cycle', () => {
  const flight = solids(ship.root);
  expect(Math.min(...flight.map((p) => p.x))).toBeCloseTo(-4.805, 4);
  expect(Math.max(...flight.map((p) => p.x))).toBeCloseTo(4.805, 4);
  ship.setWingFold(1);
  ship.setWingFold(0);
  ship.setLanding(1);
  for (const side of [-1, 1]) {
    const panel = scene.getTransformNodeByName('pioneer-wing-hinge-' + side)!;
    const localX = 3.5 - (PIONEER_MOUNT.hingeX - PIONEER_MOUNT.wingRootX);
    const tip = Vector3.TransformCoordinates(
      new Vector3(localX, 0, 0),
      panel.computeWorldMatrix(true)
    );
    expect(tip.y).toBeCloseTo(0.7, 4);
    expect(tip.x).toBeCloseTo(side * (1.1 + Math.sqrt(3.5 ** 2 - 1.2 ** 2)), 4);
  }
  const stair = scene.getTransformNodeByName('pioneer-dorsal-stair')!;
  const end = Vector3.TransformCoordinates(new Vector3(0, 3.94, 0), stair.computeWorldMatrix(true));
  expect(end.y).toBeCloseTo(0.07, 4);
  expect(end.z).toBeCloseTo(1.3 + Math.sqrt(3.94 ** 2 - 1.83 ** 2), 4);
  for (const foot of LANDING_FEET) {
    const shoe = scene.getMeshByName('pioneer-pylon-shoe-' + foot.id)!;
    expect(shoe.isEnabled()).toBe(true);
    expect(shoe.position.equalsWithEpsilon(new Vector3(foot.x, 0, foot.z), 0.0001)).toBe(true);
  }
});
