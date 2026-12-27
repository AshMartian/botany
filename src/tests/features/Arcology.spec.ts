import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  PBRMaterial,
  Ray,
  Scene,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { MachineParts } from '@/models/building/MachineParts';
import { buildArcology, createPlacedArcology } from '@/models/building/Arcology';

let engine: NullEngine, scene: Scene, camera: FreeCamera;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  camera = new FreeCamera('visitor', new Vector3(0, 2, 24), scene);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(16.67);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

for (const [type, radius, height, entry] of [
  ['residential_tower', 6.5, 33, 5.65],
  ['industrial_factory', 9.5, 9, 7.36],
] as const) {
  it(type + ' keeps a level foundation, a bounded draw count and a working command console', () => {
    const root = new TransformNode(type + '_root', scene);
    buildArcology(root, type, type);
    const meshes = root.getChildMeshes();
    const bounds = root.getHierarchyBoundingVectors();
    expect(bounds.min.y).toBeCloseTo(0, 4);
    expect(bounds.max.y).toBeGreaterThanOrEqual(height);
    expect(meshes.length).toBeLessThanOrEqual(16);
    expect(new Set(meshes.map((mesh) => mesh.material)).size).toBe(7);
    expect(meshes.reduce((total, mesh) => total + mesh.getTotalIndices() / 3, 0)).toBeLessThan(
      10000
    );
    let footprint = 0;
    for (const mesh of meshes) {
      const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!pos) throw Error('missing geometry');
      const matrix = mesh.computeWorldMatrix(true);
      for (let i = 0; i < pos.length; i += 3) {
        const vertex = Vector3.TransformCoordinates(Vector3.FromArray(pos, i), matrix);
        if (vertex.y < 0.1) footprint = Math.max(footprint, Math.hypot(vertex.x, vertex.z));
      }
    }
    expect(footprint).toBeLessThanOrEqual(radius);
    const screen = scene.pickWithRay(new Ray(new Vector3(0, 1.5, 1), new Vector3(0, 0, -1), 5));
    expect(screen?.pickedMesh?.metadata).toMatchObject({
      controlConsole: true,
      interactionZone: 'automation',
      isInteractable: true,
    });
  });
  it(
    type + ' admits the player in both directions and closes after departure at a rotated site',
    () => {
      const root = new TransformNode(type + '_root', scene);
      buildArcology(root, type, type);
      root.position.set(-54, 12, 104);
      root.rotation.y = 1.194;
      const matrix = root.computeWorldMatrix(true);
      const world = (x: number, y: number, z: number) =>
        Vector3.TransformCoordinates(new Vector3(x, y, z), matrix);
      function tick(z: number) {
        camera.position.copyFrom(world(0, 2, z));
        camera.getViewMatrix(true);
        for (let i = 0; i < 45; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
        for (const mesh of root.getChildMeshes()) {
          mesh.checkCollisions = true;
          mesh.computeWorldMatrix(true);
        }
      }
      function passage(x = 0, height = 1.5) {
        const ray = Ray.CreateNewFromTo(world(x, height, entry + 1), world(x, height, 0.7));
        return scene.pickWithRay(ray)?.pickedMesh;
      }
      tick(entry + 10);
      expect(passage()?.metadata?.airlockDoor).toBe(true);
      tick(entry + 1);
      for (const x of [-0.8, 0, 0.8])
        for (const y of [0.21, 1.5, 2.23]) expect(passage(x, y)?.name).toBeUndefined();
      // Same radius and height as Body.ts. Sweep the actual Babylon collider
      // through the pressure frame instead of assuming a clear centre line.
      const foot = MeshBuilder.CreateBox(
        'playerFoot_test',
        { width: 0.6, height: 1.78, depth: 0.6 },
        scene
      );
      foot.isPickable = false;
      foot.ellipsoid.set(0.3, 0.89, 0.3);
      foot.position.copyFrom(world(0, 0.96, entry + 0.44));
      const step = Vector3.TransformNormal(new Vector3(0, 0, -0.1), matrix);
      for (let i = 0; i < entry * 10; i++) {
        foot.computeWorldMatrix(true);
        foot.moveWithCollisions(step);
      }
      expect(Vector3.Distance(foot.position, world(0, 0.96, 0.44))).toBeLessThan(0.12);
      tick(-0.55);
      expect(passage()?.metadata?.airlockDoor).toBe(true);
      tick(entry - 2.5);
      expect(passage()?.name).toBeUndefined();
      root.dispose(false, true);
      tick(entry + 1);
      expect(scene.meshes.map((m) => m.name)).toEqual(['playerFoot_test']);
    }
  );
}

it('restores each tower skyline and lit windows from its saved ID', () => {
  const variant = (id: string) => {
    const root = new TransformNode(id, scene);
    buildArcology(root, 'placed_' + id, 'residential_tower');
    const meshes = root.getChildMeshes();
    const geometry = (finish: string) => {
      const mesh = meshes.find((part) => part.name.endsWith('residential_tower_' + finish));
      const positions = mesh?.getVerticesData(VertexBuffer.PositionKind);
      if (!positions) throw Error('missing tower ' + finish);
      return Array.from(positions);
    };
    const result = { glazing: geometry('glazing'), occupied: geometry('occupied') };
    expect(root.getHierarchyBoundingVectors().max.y).toBeCloseTo(33.149);
    expect(meshes.length).toBeLessThanOrEqual(16);
    root.dispose(false, true);
    return result;
  };
  const a = variant('block1');
  const b = variant('block2');
  expect(a.glazing).not.toEqual(b.glazing);
  expect(a.occupied).not.toEqual(b.occupied);
  expect(variant('block1')).toEqual(a);
});

it('keeps alloy texture density constant across rails, walls and sloped roof panels', () => {
  const root = new TransformNode('panel', scene);
  const alloy = new PBRMaterial('alloy', scene);
  const parts = new MachineParts(root);
  parts.box(alloy, [1, 3, 2], [12, 2.93, 0.12], [0.386, 0.221, 0.1]);
  parts.box(alloy, [1, 3, 8], [0.04, 2.3, 0.16]);
  parts.finish('panels');
  const mesh = root.getChildMeshes()[0];
  const xyz = mesh.getVerticesData(VertexBuffer.PositionKind);
  const uv = mesh.getVerticesData(VertexBuffer.UVKind);
  const indices = mesh.getIndices();
  if (!xyz || !uv || !indices) throw Error('missing panel data');
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i],
      b = indices[i % 3 === 2 ? i - 2 : i + 1];
    const distance = Vector3.Distance(Vector3.FromArray(xyz, a * 3), Vector3.FromArray(xyz, b * 3));
    const delta = Math.hypot(uv[2 * a] - uv[2 * b], uv[2 * a + 1] - uv[2 * b + 1]);
    expect(delta * 3).toBeCloseTo(distance, 4);
  }
});

it('shares placed hardware while preserving door movement, targeting and removal per site', () => {
  const left = createPlacedArcology(scene, 'placed_left', 'industrial_factory');
  const right = createPlacedArcology(scene, 'placed_right', 'industrial_factory');
  const tower = createPlacedArcology(scene, 'placed_city', 'residential_tower');
  right.position.x = 32;
  tower.position.x = 64;
  function panel(root: TransformNode) {
    const leaf = root
      .getChildMeshes()
      .find((m) => m.metadata?.airlockDoor && m.metadata.side === 1);
    if (!leaf || !(leaf.parent instanceof TransformNode)) throw Error('missing right hatch');
    return { mesh: leaf, pivot: leaf.parent };
  }
  const a = panel(left),
    b = panel(right),
    c = panel(tower);
  expect(a.mesh).not.toBe(b.mesh);
  expect(a.mesh.geometry).toBe(b.mesh.geometry);
  expect(a.mesh.geometry).toBe(c.mesh.geometry);
  expect(left.getChildMeshes(true)[0].geometry).toBe(right.getChildMeshes(true)[0].geometry);
  expect(tower.getChildMeshes(true)[0].geometry).not.toBe(left.getChildMeshes(true)[0].geometry);
  expect(scene.materials.filter((m) => m.name.startsWith('master_arcology'))).toHaveLength(7);
  function approach(x: number) {
    camera.position.set(x, 1.6, 7.4);
    camera.getViewMatrix(true);
    for (let i = 0; i < 60; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
  }
  function target(x: number) {
    const ray = new Ray(new Vector3(x, 1.5, 8), new Vector3(0, 0, -1), 12);
    return scene.pickWithRay(ray)?.pickedMesh;
  }
  approach(0);
  expect(a.pivot.position.x).toBeCloseTo(1.54);
  expect(b.pivot.position.x).toBe(0);
  expect(c.pivot.position.x).toBe(0);
  expect(target(0)?.metadata?.controlConsole).toBe(true);
  expect(target(32)?.metadata?.airlockDoor).toBe(true);
  left.dispose(false, false);
  expect(a.mesh.isDisposed()).toBe(true);
  approach(32);
  expect(b.pivot.position.x).toBeCloseTo(1.54);
  expect(target(0)).toBeNull();
  expect(target(32)?.metadata?.interactionZone).toBe('automation');
  right.dispose(false, false);
  approach(64);
  expect(target(64)?.metadata?.controlConsole).toBe(true);
  tower.dispose(false, false);
  expect(scene.meshes.every((m) => !m.isVisible && !m.isPickable && !m.checkCollisions)).toBe(true);
});
