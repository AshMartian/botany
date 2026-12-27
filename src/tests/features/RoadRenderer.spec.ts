import { Constants, Mesh, NullEngine, Ray, Scene, Vector3, VertexBuffer } from '@babylonjs/core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  type RoadNetwork,
  roadJunctions,
  roadHeight,
  roadLength,
  roadPose,
  LANE_OFFSET,
  CIRCLE_LANE,
} from '@/models/building/RoadNetwork';
import { renderRoads } from '@/services/RoadRenderer';
import { quoteRoad } from '@/services/RoadSurvey';
import { roadExclusions, screeTransforms, type RockClearance } from '@/models/terrain/Scree';
import { APRON_LENGTH, terminalRunoff } from '@/models/building/RoadApron';

let scene: Scene;
beforeEach(() => {
  scene = new Scene(new NullEngine());
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
});
afterEach(() => {
  scene.getEngine().dispose();
  vi.unstubAllGlobals();
});

function pave(...strokes: number[][]) {
  let net: RoadNetwork = { nodes: [], edges: [] };
  let id = 0;
  for (const [x, z, u, v, lift = 0] of strokes) {
    const result = quoteRoad(
      net,
      { a: { x, z }, b: { x: u, z: v }, lift, id: 'art' + id++ },
      () => 0
    );
    if (result.issue) throw Error(result.issue);
    net = result.network;
  }
  const mesh = renderRoads(scene, net);
  if (!mesh) throw Error('No deck');
  mesh.computeWorldMatrix(true);
  return { mesh, net };
}

function elevation(mesh: Mesh, x: number, z: number) {
  const result = new Ray(new Vector3(x, 18, z), Vector3.Down(), 22).intersectsMesh(mesh);
  if (!result.pickedPoint) throw Error('No surface over ' + x + ', ' + z);
  return result.pickedPoint.y;
}

test('both wheel paths follow the elevated deck above the lower road and keep clear of braces', () => {
  const { mesh, net } = pave([-35, 0, 35, 0], [0, -40, 0, 40, 6]);
  const bridge = net.edges.find((e) => e.lift);
  if (!bridge) throw Error('Missing span');
  expect(mesh.metadata.piers).toBeGreaterThan(0);
  for (const sign of [-1, 1]) {
    for (let i = 1; i < 80; i++) {
      const y = elevation(mesh, sign * LANE_OFFSET, i - 40);
      expect(Math.abs(y - roadHeight(bridge, i / 80))).toBeLessThan(0.02);
    }
    for (let i = -8; i <= 8; i++) {
      const lower = new Ray(new Vector3(i, 3, sign * LANE_OFFSET), Vector3.Down(), 5);
      expect(lower.intersectsMesh(mesh).pickedPoint?.y).toBeCloseTo(0.105, 1);
    }
  }
  expect(mesh.getChildMeshes().length).toBe(1);
  expect(mesh.getChildMeshes()[0].checkCollisions).toBe(false);
});

test('the four-arm circle has continuous lane coverage, a raised central beacon and weathered paint', () => {
  const { mesh } = pave([-28, 0, 28, 0], [0, 28, 0, -28]);
  expect(mesh.metadata.roundabouts).toBe(1);
  expect(elevation(mesh, 0.09, 0.06)).toBeGreaterThan(2);
  for (let i = 0; i < 100; i++) {
    const t = (2 * Math.PI * (i + 0.1)) / 100;
    for (const r of [CIRCLE_LANE, 8.7]) {
      expect(elevation(mesh, r * Math.sin(t), r * Math.cos(t))).toBeCloseTo(0.105, 1);
    }
  }
  for (const sign of [-1, 1])
    for (let j = 1; j < 100; j++) {
      const d = 7.4 + j * 0.035;
      expect(elevation(mesh, d, sign * 4.22)).toBeCloseTo(0.105, 1);
    }
  const lane = mesh.getVerticesData('ttLane');
  if (!lane) throw Error('Missing weather layer');
  expect(lane.length).toBe(mesh.getTotalVertices() * 3);
  const tags = new Set(Array.from(lane).filter((_, i) => i % 3 === 2));
  expect(tags).toEqual(new Set([0, 1, 2]));
  for (const attr of [VertexBuffer.PositionKind, VertexBuffer.NormalKind, 'ttLane'])
    expect(Array.from(mesh.getVerticesData(attr) ?? []).every(Number.isFinite)).toBe(true);
});

test('skewed road mouths and both tracks meet the six-way circle without gaps', () => {
  const arms = [0, 40, 111, 176, 236, 297].map((angle) => (angle * Math.PI) / 180);
  const { mesh, net } = pave(...arms.map((t) => [0, 0, 32 * Math.cos(t), 32 * Math.sin(t)]));
  const j = roadJunctions(net).get(net.nodes[0].id);
  if (!j?.island) throw Error('Missing central island');
  expect(mesh.metadata.roundabouts).toBe(1);
  for (let i = 0; i < 100; i++) {
    const t = (2 * Math.PI * (i + 0.1)) / 100;
    for (const r of [j.lane - 1.8, j.lane + 1.8])
      expect(elevation(mesh, r * Math.cos(t), r * Math.sin(t))).toBeCloseTo(j.site.y, 1);
  }
  for (const t of arms)
    for (const side of [-4.21, -LANE_OFFSET, LANE_OFFSET, 4.21]) {
      for (const d of [j.radius - 0.94, j.radius - 0.04, j.radius + 0.04]) {
        expect(
          elevation(
            mesh,
            d * Math.cos(t) - side * Math.sin(t),
            d * Math.sin(t) + side * Math.cos(t)
          )
        ).toBeCloseTo(j.site.y, 1);
      }
    }
});

test('turns join either approach with no holes in the inner or outer lane', () => {
  for (const x of [1, -1]) {
    const { mesh } = pave([0, 28, 0, 0], [x * 28, 0, 0, 0]);
    expect(mesh.metadata.roundabouts).toBe(0);
    for (let i = 0; i <= 32; i++) {
      const a = (i * Math.PI) / 64;
      for (const r of [5 - LANE_OFFSET, 5 + LANE_OFFSET]) {
        expect(elevation(mesh, x * (5 - r * Math.cos(a)), 5 - r * Math.sin(a))).toBeCloseTo(
          0.105,
          2
        );
      }
    }
  }
});

test('a curved viaduct sweeps both lanes, the safety rails and offset bearing around the surveyed arc', () => {
  const radius = 28,
    count = 64;
  const path = Array.from({ length: count + 1 }, (_, i) => {
    const angle = (Math.PI * i) / (2 * count);
    return { x: radius * (1 - Math.cos(angle)), z: radius * Math.sin(angle) };
  });
  const heights = path.map((_, i) => 0.105 + 2.85 * Math.sin((Math.PI * i) / count));
  const a = { ...path[0], id: 'a', y: heights[0] },
    b = { ...path[count], id: 'b', y: heights[count] };
  const edge: RoadNetwork['edges'][number] = {
    from: a.id,
    to: b.id,
    id: 'arc',
    lift: 2.85,
    path,
    heights,
    piers: [],
  };
  edge.piers.push({ d: roadLength(a, b, edge) / 2, side: 2.4, ground: 0 });
  const net = { nodes: [a, b], edges: [edge] };
  const mesh = renderRoads(scene, net);
  if (!mesh) throw Error('Missing curve');
  mesh.computeWorldMatrix(true);
  for (const sign of [-1, 1]) {
    for (let i = 1; i < 2 * count; i++) {
      const t = i / (2 * count),
        theta = (t * Math.PI) / 2;
      const heightAt = (side: number) => {
        const r = radius - side * sign;
        return elevation(mesh, radius - r * Math.cos(theta), r * Math.sin(theta));
      };
      expect(Math.abs(heightAt(LANE_OFFSET) - roadHeight(edge, t))).toBeLessThan(0.02);
      if (t > 0.25 && t < 0.75) expect(heightAt(4.38) - roadHeight(edge, t)).toBeCloseTo(0.808, 1);
    }
  }
  expect(
    new Ray(new Vector3(radius / 2, 9, radius / 2), Vector3.Down(), 10).intersectsMesh(mesh).hit
  ).toBe(false);
  const bearing = roadPose(a, b, edge, 0.5, 2.4);
  expect(
    new Ray(new Vector3(bearing.x, 1.1, bearing.z), Vector3.Down(), 1.5).intersectsMesh(mesh).hit
  ).toBe(true);
  expect(
    roadExclusions.get(scene)?.some(({ x, z }) => Math.hypot(x - bearing.x, z - bearing.z) < 1e-4)
  ).toBe(true);
});

test('a local preview shades the altered junction without clearing terrain or highlighting adjoining roads', () => {
  const { mesh, net } = pave([-30, 0, 30, 0], [0, 30, 0, -30]);
  const before = roadExclusions.get(scene);
  expect(before?.length).toBeGreaterThan(0);
  const preview = renderRoads(scene, net, true, [net.edges[0]]);
  const remove = renderRoads(scene, net, true, net.edges[0].id);
  const lower = renderRoads(scene, net, true, [net.edges[0]], true);
  expect(lower?.material?.depthFunction).toBe(Constants.ALWAYS);
  expect(preview?.material?.depthFunction).not.toBe(Constants.ALWAYS);
  lower?.dispose();
  expect(preview?.metadata).toMatchObject({ preview: true, roads: 1, roundabouts: 1 });
  expect(remove?.metadata).toMatchObject({ preview: true, roads: 1, roundabouts: 0 });
  preview?.dispose();
  remove?.dispose();
  expect(roadExclusions.get(scene)).toBe(before);
  mesh.dispose();
  expect(roadExclusions.has(scene)).toBe(false);
});

test('retrofitting a roundabout onto a rising curve keeps both edges flush through the turn', () => {
  const first = quoteRoad(
    { nodes: [], edges: [] },
    {
      id: 'curve',
      a: { x: -24, z: 20 },
      b: { x: 24, z: 20 },
      lift: 0,
      waypoints: [{ x: 0, z: 28, curved: true, rise: 3.2 }],
    },
    () => 0
  );
  expect(first.issue).toBeFalsy();
  let net = first.network;
  for (const [x, z] of [
    [42, 5],
    [51, 39],
  ]) {
    const q = quoteRoad(
      net,
      { id: 'join' + x, a: { x: 24, z: 20 }, b: { x, z }, lift: 0 },
      () => 0
    );
    expect(q.issue).toBeFalsy();
    net = q.network;
  }
  const mesh = renderRoads(scene, net);
  if (!mesh) throw Error('Missing junction');
  mesh.computeWorldMatrix(true);
  expect(mesh.metadata.roundabouts).toBe(1);
  const edge = net.edges.find((e) => e.path);
  const a = net.nodes.find((n) => n.id === edge?.from),
    b = net.nodes.find((n) => n.id === edge?.to);
  if (!edge || !a || !b) throw Error('Missing curve');
  const { dx, dz } = roadPose(a, b, edge, 1);
  for (const x of [-4, -2.1, 2.1, 4]) {
    for (let i = -16; i <= 16; i++) {
      const d = 9 + (i + 0.2) * 0.02;
      expect(elevation(mesh, b.x - d * dx + x * dz, b.z - d * dz - x * dx)).toBeCloseTo(b.y, 0);
    }
  }
});

test('the two terminal aprons meet both lane heights on a cross slope and stop at an impassable drop', () => {
  const soil = (x: number) => 0.05 * x;
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: (x: number) => ({ y: soil(x) }) });
  const { mesh, net } = pave([0, 0, 0, 24]);
  for (const node of net.nodes) {
    const heading = { dx: 0, dz: node.z === 0 ? -1 : 1 };
    for (const side of [-LANE_OFFSET, LANE_OFFSET]) {
      const toe = terminalRunoff(node, heading, side, soil);
      if (!toe) throw Error('Missing lane access');
      const z = node.z + heading.dz * (APRON_LENGTH - 0.01);
      expect(elevation(mesh, toe.x, z)).toBeCloseTo(toe.y, 2);
    }
  }
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: -2 }) });
  const steep = pave([0, 0, 0, 24]).mesh;
  const outside = new Ray(new Vector3(0, 1, -1), Vector3.Down(), 3);
  expect(outside.intersectsMesh(steep).hit).toBe(false);
});

test('scree clears beneath low pavement and remains in place under high spans', () => {
  const positions = new Float32Array(32 * 32 * 3);
  for (let i = 0; i < 32 * 32; i++) {
    positions[3 * i] = i % 32;
    positions[3 * i + 2] = Math.floor(i / 32);
  }
  const scatter = (sites: RockClearance[]) =>
    screeTransforms('0_0', positions, 32, new Uint8Array(32 * 32 * 4), 32, sites);
  const flat = scatter([]);
  expect(flat.length).toBeGreaterThan(0);
  const area = { x: 16, z: 16, radius: 40 };
  expect(scatter([{ ...area, bottom: 4 }])).toEqual(flat);
  expect(scatter([{ ...area, bottom: -0.2 }])).toHaveLength(0);
});

test('previews are pick-through, and replacing the network releases owned materials and colliders', () => {
  const collisions = {
    listCollisions: [] as Mesh[],
    appendCollisionByMeshes: (m: Mesh[]) => collisions.listCollisions.push(...m),
  };
  vi.stubGlobal('collisions', collisions);
  const { mesh, net } = pave([0, 0, 0, 40, 3]);
  expect(collisions.listCollisions).toEqual([mesh]);
  expect(mesh.isPickable && mesh.checkCollisions).toBe(true);
  const preview = renderRoads(scene, net, true);
  if (!preview) throw Error('No preview');
  expect(preview.isPickable || preview.checkCollisions).toBe(false);
  expect(preview.material?.alpha).toBeLessThan(1);
  expect(collisions.listCollisions).toEqual([mesh]);
  preview.dispose();
  mesh.dispose();
  expect(collisions.listCollisions).toEqual([]);
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials.filter((m) => /Freight|Road preview/.test(m.name))).toHaveLength(0);
  expect(renderRoads(scene, { edges: [], nodes: [] })).toBeUndefined();
});
