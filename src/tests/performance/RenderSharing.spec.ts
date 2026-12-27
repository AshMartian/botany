import { expect, it } from 'vitest';
import {
  Bone,
  InstancedMesh,
  Matrix,
  MeshBuilder,
  NullEngine,
  Scene,
  Skeleton,
  StandardMaterial,
  TransformNode,
  VertexBuffer,
} from '@babylonjs/core';
import { crewCasters } from '@/services/CrewShadows';
import { gaugeInstances } from '@/services/GaugeInstances';

it('shares the gauges while preserving fill transforms and releasing the last template', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const make = (name: string) =>
      gaugeInstances(new TransformNode(name, scene), 'gauge', (root) => {
        const part = MeshBuilder.CreateBox(root.name + '_fill', {}, scene);
        part.position.set(1, 2, 3);
        part.parent = root;
        part.metadata = { tankGauge: true };
      });
    const a = make('one'),
      b = make('two');
    const bar = a.getChildMeshes()[0] as InstancedMesh,
      other = b.getChildMeshes()[0] as InstancedMesh;
    expect(bar.sourceMesh).toBe(other.sourceMesh);
    expect(bar.sourceMesh.isVisible).toBe(false);
    expect(bar.isVisible).toBe(true);
    expect(bar.isPickable).toBe(false);
    expect(bar.checkCollisions).toBe(false);
    bar.scaling.y = 0.5;
    bar.position.y = 1;
    expect(other.scaling.y).toBe(1);
    expect(other.position.asArray()).toEqual([1, 2, 3]);
    const source = bar.sourceMesh;
    a.dispose();
    expect(source.isDisposed()).toBe(false);
    b.dispose();
    expect(source.isDisposed()).toBe(true);
  } finally {
    engine.dispose();
  }
});

it('uses one camera-invisible skinned caster with the same geometry and bone assignments', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode('actor', scene),
      rig = new Skeleton('suit', 'suit', scene);
    const base = new Bone('base', rig, null, Matrix.Identity());
    new Bone('hand', rig, base, Matrix.Identity());
    const suit = [0, 1].map((i) => {
      const part = MeshBuilder.CreateBox(
        'Colonist 1 / Field suit_primitive' + i,
        { size: i + 1 },
        scene
      );
      part.parent = root;
      part.skeleton = rig;
      part.material = new StandardMaterial('pigment' + i, scene);
      const bones = new Float32Array(part.getTotalVertices() * 4);
      const weights = new Float32Array(bones.length);
      for (let j = 0; j < bones.length; j += 4) {
        bones[j] = i;
        weights[j] = 1;
      }
      part.setVerticesData(VertexBuffer.MatricesIndicesKind, bones);
      part.setVerticesData(VertexBuffer.MatricesWeightsKind, weights);
      return part;
    });
    const merged = crewCasters(suit);
    expect(merged).toHaveLength(1);
    const [shadow] = merged;
    expect(shadow.layerMask).toBe(0);
    expect(shadow.skeleton).toBe(rig);
    expect(shadow.parent).toBe(root);
    expect(shadow.isPickable || shadow.checkCollisions).toBe(false);
    expect(shadow.getTotalIndices()).toBe(72);
    for (const kind of ['position', 'normal', 'matricesIndices', 'matricesWeights']) {
      expect(Array.from(shadow.getVerticesData(kind) ?? [])).toEqual(
        suit.flatMap((m) => Array.from(m.getVerticesData(kind) ?? []))
      );
    }
    expect(suit.every((m) => m.isVisible && m.layerMask)).toBe(true);
    suit[0].position.y = 1;
    expect(crewCasters(suit)).toBe(suit);
    root.dispose();
    expect(shadow.isDisposed()).toBe(true);
  } finally {
    engine.dispose();
  }
});
