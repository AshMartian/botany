// Convert the FK-checked, Aster-retargeted Kimodo benchmark to compact, local
// upper-body tracks. Leave gait, hands and prop constraints to the runtime.
import { readFileSync, writeFileSync } from 'node:fs';
import { inspect } from '../../src/models/common/character/wardrobe.mjs';
const data = readFileSync(process.argv[2]);
const { model, end } = inspect(data);
const result = {};
for (const task of ['console', 'helmet', 'sit', 'tend', 'wave']) {
  const clip = model.animations.find((a) => a.name === task + '-42');
  const out = (result[task] = {});
  for (const channel of clip.channels) {
    const bone = model.nodes[channel.target.node].name;
    const arm = task === 'wave' && ['RightArm', 'RightForeArm', 'RightHand'].includes(bone);
    if (!arm && !['Spine', 'Spine1', 'Spine2', 'Neck', 'Head'].includes(bone)) continue;
    const accessor = model.accessors[clip.samplers[channel.sampler].output];
    if (
      channel.target.path !== 'rotation' ||
      accessor.count !== 120 ||
      accessor.componentType !== 5126
    )
      throw Error('Expected 120 quaternion samples');
    const view = model.bufferViews[accessor.bufferView];
    const offset = end + 8 + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const samples = (out[bone] = []);
    for (let frame = 0; frame < 120; frame += 3) {
      for (let i = 0; i < 4; i++)
        samples.push(
          Math.round(data.readFloatLE(offset + frame * (view.byteStride ?? 16) + i * 4) * 32767)
        );
    }
  }
}
writeFileSync(
  'src/services/ActivityTracks.ts',
  '// Generated with scripts/colonists/sample-motion.mjs from Kimodo seed 42. See docs/KIMODO_EVALUATION.md.\n// prettier-ignore\nexport const tracks: Record<string,Record<string,number[]>> = ' +
    JSON.stringify(result) +
    ';\n'
);
