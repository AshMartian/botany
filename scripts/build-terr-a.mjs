// Humanoit's public game-profile reducer gives both the procedural player
// and its offline export the same Mixamo hierarchy as the original game.
import { writeFileSync } from 'node:fs';
import { dir, rig } from './game-rig.mjs';
const { skeleton, finish } = rig();
const glb = Buffer.from(await finish());
const split = 20 + glb.readUInt32LE(12);
const model = JSON.parse(glb.subarray(20, split));
const joints = skeleton.bones.map((bone) => model.nodes.findIndex((n) => n.name === bone.name));
if (joints.includes(-1)) throw Error('Missing joint');
const matrices = new Float32Array(skeleton.boneInverses.flatMap((m) => m.toArray()));
const bufferView =
  model.bufferViews.push({
    buffer: 0,
    byteOffset: model.buffers[0].byteLength,
    byteLength: matrices.byteLength,
  }) - 1;
const inverseBindMatrices =
  model.accessors.push({
    bufferView,
    componentType: 5126,
    type: 'MAT4',
    count: joints.length,
  }) - 1;
model.skins = [{ joints, inverseBindMatrices }];
model.buffers[0].byteLength += matrices.byteLength;
model.asset.generator = 'Terraform Together • Terr-A / Humanoit game profile';
const json = Buffer.from(JSON.stringify(model));
const header = Buffer.alloc(4);
header.writeUInt32LE(json.length);
const file = Buffer.concat([header, json, glb.subarray(split + 8), Buffer.from(matrices.buffer)]);
writeFileSync(new URL('Terr-A.rig', dir), file);
console.log('Terr-A.rig', file.length, joints.length, 'joints', model.animations.length, 'clips');
