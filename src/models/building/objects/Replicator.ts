// src/models/building/objects/Replicator.ts
import { BuildObject, IBuildObject } from '../BuildObject';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';

export class Replicator extends BuildObject implements IBuildObject {
  constructor() {
    super(
      'replicator_01',
      'Replicator',
      'Terr-B processor. Manually craft or run timed 20-second batches from its 64-item buffer. Includes a 5 kW bootstrap RTG.',
      { Regolith: 3 },
      '/resources/graphics/prefabs/building/replicator.glb',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 1,
        tags: ['Crafting', 'Colony'],
        proceduralPreset: 'replicator',
        footprintRadius: 1.5,
      }
    );
  }
}
