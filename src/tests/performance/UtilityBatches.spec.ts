import { it, expect } from 'vitest';
import { trackFactoryRoom } from '@/models/building/FactoryVisibility';
import {
  FreeCamera,
  TransformNode,
  Mesh,
  NullEngine,
  Ray,
  Scene,
  StandardMaterial,
  Vector3,
} from '@babylonjs/core';
import { utilityBatches } from '@/services/UtilityBatches';
import { utilityMeshes } from '@/services/UtilityMesh';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';

it('preserves every fitting, line hit, status change and route removal in the utility batches', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const materials = Array.from({ length: 5 }, (_, i) => new StandardMaterial('coat-' + i, scene));
    const make = (x: number) => {
      const parts = utilityMeshes(scene, [new Vector3(x, 1, 0), new Vector3(x, 1, 5)], 'wire');
      for (const [i, m] of parts.entries()) {
        m.material = materials[i];
        m.metadata = { siteLineId: 'wire' + x };
        m.isPickable = false;
        m.computeWorldMatrix(true);
      }
      return parts;
    };
    const wires = [make(0), make(5), make(120)];
    const sample = () =>
      pickWorldRay(
        scene,
        new Ray(new Vector3(5, 3, 2), Vector3.Down(), 4),
        (m) => m.isVisible && !!m.metadata?.siteLineId
      );
    const initial = sample();
    expect(initial?.pickedMesh?.metadata.siteLineId).toBe('wire5');
    const batch = utilityBatches(scene);
    const draws = () =>
      scene.meshes.filter((m): m is Mesh => m instanceof Mesh && m.name.startsWith('utility/'));
    const mask = wires[0][0].layerMask;
    batch(wires);
    const first = draws();
    expect(first).toHaveLength(4);
    for (const [i, m] of first.entries()) {
      expect(m.getTotalIndices()).toBe(
        wires[0][i].getTotalIndices() + wires[1][i].getTotalIndices()
      );
      expect(m.material).toBe(materials[i]);
      expect(m.isPickable || m.checkCollisions).toBe(false);
      expect(m.layerMask).toBe(mask);
      expect(wires[0][i].layerMask).toBe(0);
      expect(wires[2][i].layerMask).toBe(mask);
    }
    expect(sample()?.pickedMesh).toBe(initial?.pickedMesh);
    batch(wires);
    expect(draws().map((m) => m.uniqueId)).toEqual(first.map((m) => m.uniqueId));
    const camera = new FreeCamera('eye', new Vector3(0, 2, 0), scene);
    camera.minZ = 0.1;
    const door = new TransformNode('hatch', scene);
    trackFactoryRoom(new TransformNode('factory', scene), [door]);
    scene.render();
    expect(first.every((m) => m.layerMask === 0)).toBe(true);
    expect(wires[0].every((m) => m.layerMask === mask)).toBe(true);
    expect(sample()?.pickedMesh).toBe(initial?.pickedMesh);
    door.position.x = 0.1;
    scene.render();
    expect(first.every((m) => m.layerMask === mask)).toBe(true);
    expect(wires[0].every((m) => m.layerMask === 0)).toBe(true);
    wires[0][3].material = materials[4];
    batch(wires);
    expect(draws()).toHaveLength(3);
    expect(first[3].isDisposed()).toBe(true);
    expect(wires[0][3].layerMask).toBe(mask);
    expect(wires[1][3].layerMask).toBe(mask);
    for (const m of wires[0]) m.dispose();
    batch(wires.slice(1));
    expect(draws()).toHaveLength(0);
    expect(wires[1].every((m) => m.layerMask === mask)).toBe(true);
    expect(sample()?.pickedMesh).toBe(initial?.pickedMesh);
  } finally {
    engine.dispose();
  }
});
