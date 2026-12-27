import { expect, it } from 'vitest';
import {
  FreeCamera,
  Mesh,
  MeshBuilder,
  NullEngine,
  Ray,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { registerBuildingBounds } from '@/models/building/BuildingBounds';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';

it('packs only visible opaque parts, preserving the individual picks, transforms and disposal', () => {
  const engine = new NullEngine();
  try {
    engine.getCaps().instancedArrays = true;
    const scene = new Scene(engine);
    const camera = new FreeCamera('eye', new Vector3(0, 2, 0), scene);
    const steel = MeshBuilder.CreateBox('master_wind_tower', {}, scene);
    steel.material = new StandardMaterial('steel', scene);
    const glass = MeshBuilder.CreateBox('master_glass', {}, scene);
    glass.material = new StandardMaterial('glass', scene);
    glass.material.alpha = 0.4;
    steel.isVisible = glass.isVisible = steel.isPickable = glass.isPickable = false;
    const sites = Array.from({ length: 150 }, (_, i) => {
      const root = new TransformNode('base' + i, scene);
      root.position.set(((i % 15) - 7) * 8, 2, 6 + Math.floor(i / 15) * 12);
      const body = steel.createInstance('mast' + i),
        pane = glass.createInstance('pane' + i);
      body.parent = pane.parent = root;
      pane.position.y = 2;
      body.checkCollisions = body.isPickable = true;
      body.computeWorldMatrix(true);
      pane.computeWorldMatrix(true);
      registerBuildingBounds(root, [body, pane], 'wind_turbine');
      return { root, body, pane };
    });
    const draw = scene.getMeshByName('district/master_wind_tower') as Mesh;
    expect(draw).toBeTruthy();
    expect(draw.geometry).not.toBe(steel.geometry);
    expect(scene.getMeshByName('district/master_glass')).toBeNull();
    const verify = () => {
      scene.render();
      const list = scene.getActiveMeshes();
      const visible = list.data.slice(0, list.length);
      // A rejected cell deliberately skips updating its child matrices. Refresh
      // all reference bounds exactly as Babylon would before individual tests.
      for (const { body } of sites) if (!body.isDisposed()) body.computeWorldMatrix(true);
      const visibleSteel = sites.filter(
        ({ body }) =>
          !body.isDisposed() &&
          body.isVisible &&
          body.isEnabled() &&
          body.isInFrustum(scene.frustumPlanes)
      );
      expect(visible.includes(draw)).toBe(visibleSteel.length > 0);
      expect(visible.some((m) => m.name.startsWith('mast'))).toBe(false);
      expect(draw.thinInstanceCount).toBe(visibleSteel.length);
      const data = draw._thinInstanceDataStorage.matrixData;
      if (!data) throw Error('No instance matrices');
      const expected = visibleSteel
        .map(({ body }) => Array.from(body.getWorldMatrix().m).join(','))
        .sort();
      const packed = Array.from({ length: draw.thinInstanceCount }, (_, i) =>
        Array.from(data.slice(i * 16, i * 16 + 16)).join(',')
      ).sort();
      expect(packed).toEqual(expected);
    };
    verify();
    expect(draw.thinInstanceCount).toBeGreaterThan(8);
    const near = sites[7];
    expect(
      pickWorldRay(scene, new Ray(camera.position, Vector3.Forward(), 10), (m) => m.checkCollisions)
        ?.pickedMesh
    ).toBe(near.body);
    near.body.rotation.z = 0.8;
    sites[22].root.position.x += 70;
    sites[37].body.isVisible = false;
    sites[52].root.setEnabled(false);
    verify();
    camera.rotation.y = Math.PI;
    verify();
    camera.rotation.y = 0;
    near.root.dispose();
    verify();
    expect(draw.isPickable || draw.checkCollisions).toBe(false);
  } finally {
    engine.dispose();
  }
});
