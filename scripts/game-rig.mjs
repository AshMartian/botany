// Offline suit authoring. Humanoit's game profile removes helper joints and remaps skin influences.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const editor = resolve(process.env.HUMANOIT_EDITOR || homedir() + '/humanoit-editor');
const load = (path) => import(pathToFileURL(resolve(editor, path)).href);
const T = await load('node_modules/three/build/three.module.js');
const addon = (path) => load('node_modules/three/examples/jsm/' + path + '.js');
const { RoundedBoxGeometry } = await addon('geometries/RoundedBoxGeometry');
const { mergeGeometries, mergeVertices } = await addon('utils/BufferGeometryUtils');
const { GLTFExporter } = await addon('exporters/GLTFExporter');
const { gameRigProfiles, reduceGameRig } = await load('src/rig/game.js');
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};
const dir = new URL('../public/resources/graphics/characters/', import.meta.url);
const raw = readFileSync(new URL('SpaceGirl.glb', dir));
const end = 20 + raw.readUInt32LE(12),
  src = JSON.parse(raw.subarray(20, end));
const skin = src.skins[0],
  profile = gameRigProfiles.mixamo.names;
const names = new Map(Object.entries(profile).map(([k, v]) => [v, k]));
function floats(id) {
  const a = src.accessors[id],
    v = src.bufferViews[a.bufferView];
  const size = { MAT4: 16, VEC3: 3, VEC4: 4, SCALAR: 1 }[a.type];
  if (a.componentType !== 5126 || !size || v.byteStride)
    throw Error('Expected packed float animation data');
  return new Float32Array(
    raw.buffer,
    raw.byteOffset + end + 8 + (v.byteOffset || 0) + (a.byteOffset || 0),
    a.count * size
  ).slice();
}
export function rig() {
  const out = new T.Scene();
  out.userData.ultrahuman = {};
  const nodes = src.nodes.map((n, i) => {
    const bone = skin.joints.includes(i) ? new T.Bone() : new T.Group();
    const name = n.name.replace(':', '');
    bone.name = names.get(name) ?? name;
    if (n.translation) bone.position.fromArray(n.translation);
    if (n.rotation) bone.quaternion.fromArray(n.rotation);
    if (n.scale) bone.scale.fromArray(n.scale);
    return bone;
  });
  src.nodes.forEach((n, i) =>
    n.children?.forEach((c) => {
      if (src.nodes[c].mesh === undefined) nodes[i].add(nodes[c]);
    })
  );
  out.add(nodes[src.scenes[0].nodes[0]]);
  out.updateMatrixWorld(true);
  const bones = skin.joints.map((i) => nodes[i]);
  const inverse = floats(skin.inverseBindMatrices);
  const skeleton = new T.Skeleton(
    bones,
    bones.map((_, i) => new T.Matrix4().fromArray(inverse, i * 16))
  );
  const ids = new Map(bones.map((b, i) => [b.name, i]));
  function finish() {
    reduceGameRig(out, { root: out, bones, skeleton }, { profile: 'mixamo' });
    const clips = src.animations
      .filter((a) => /^(Idle|Walk|Run|Sprint|JumpStart|JumpMiddle|JumpFinish)$/.test(a.name))
      .map((a) => {
        const tracks = [];
        for (const { target, sampler } of a.channels) {
          const bone = nodes[target.node];
          if (!skeleton.bones.includes(bone)) continue;
          const path = { rotation: 'quaternion', translation: 'position', scale: 'scale' }[
            target.path
          ];
          const Track =
            target.path === 'rotation' ? T.QuaternionKeyframeTrack : T.VectorKeyframeTrack;
          const s = a.samplers[sampler];
          tracks.push(
            new Track(bone.name + '.' + path, floats(s.input), floats(s.output)).optimize()
          );
        }
        return new T.AnimationClip(a.name, -1, tracks);
      });
    return new GLTFExporter().parseAsync(out, {
      binary: true,
      animations: clips,
      onlyVisible: false,
    });
  }
  return { out, skeleton, ids, finish };
}
export { T, RoundedBoxGeometry, mergeGeometries, mergeVertices, dir };
