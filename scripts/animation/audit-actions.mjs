// Run with npm run animation:audit -- --out /tmp/actions.json [--all-attachments].
// Samples the shipped rig and skin geometry. Visual review remains a separate gate.
import { writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Vector3 } from '@babylonjs/core';
import { collectionRig } from '../../src/tests/helpers/CollectionRig';
import { actionMotions, collectionMotion } from '../../src/models/common/character/ActionMotion';

const outputIndex = process.argv.indexOf('--out');
const output = outputIndex < 0 ? '/tmp/character-action-audit.json' : process.argv[outputIndex + 1];
if (!output) throw Error('--out needs a filename');
const attachments = process.argv.includes('--all-attachments')
  ? ['Bare', 'Clamp', 'Scanner', 'Auger']
  : ['Bare', 'Clamp'];
const targets = process.argv.includes('--all-targets') ? [-0.85, 0, 0.85] : [0];
const descriptor = Object.getOwnPropertyDescriptor(performance, 'now');
let clock = 1;
Object.defineProperty(performance, 'now', { configurable: true, value: () => clock });
const results = [];
try {
  for (const width of [80, 100, 130])
    for (const grade of [-0.2, 0, 0.2])
      for (const attachment of attachments)
        for (const scoop of [false, true])
          for (const yaw of targets) {
            clock = 1;
            const body = {
              width,
              hips: 210 - width,
              arms: width,
              left: attachment,
              right: attachment,
            };
            const rig = await collectionRig(body, grade, yaw);
            try {
              const feet = ['LeftFoot', 'RightFoot'].map(rig.point);
              const promise = rig.request(scoop);
              const frames = [];
              let maxFootDriftM = 0,
                minHandClearanceM = Infinity,
                contactErrorM = null;
              for (let ms = 0; ms <= 700; ms += 10) {
                clock = 1 + ms;
                rig.reset();
                rig.motion();
                const state = rig.snapshot();
                const normal = new Vector3(0, 1, grade).normalize();
                const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
                const tangent = forward
                  .subtract(normal.scale(Vector3.Dot(forward, normal)))
                  .normalize();
                const radial = Vector3.Cross(normal, tangent).normalize();
                const expected = rig.target.position
                  .add(radial.scale(scoop ? 0.085 : 0))
                  .add(normal.scale(collectionMotion.palmPaddingM));
                if (state?.phase === 'recover' && contactErrorM === null)
                  contactErrorM = Vector3.Distance(rig.palm('Right'), expected);
                for (const [index, name] of ['LeftFoot', 'RightFoot'].entries())
                  maxFootDriftM = Math.max(
                    maxFootDriftM,
                    Vector3.Distance(rig.point(name), feet[index])
                  );
                minHandClearanceM = Math.min(minHandClearanceM, rig.handClearance());
                if (ms % 50 === 0)
                  frames.push({
                    ms,
                    phase: state?.phase ?? 'idle',
                    palm: rig.palm('Right').asArray(),
                  });
                rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
              }
              results.push({
                body,
                grade,
                yaw,
                action: scoop ? 'Scoop' : 'Collect',
                accepted: await promise,
                maxFootDriftM,
                minHandClearanceM,
                contactErrorM,
                frames,
              });
            } finally {
              rig.dispose();
            }
          }
} finally {
  if (descriptor) Object.defineProperty(performance, 'now', descriptor);
  else delete performance.now;
}
const failures = results.filter(
  (r) =>
    !r.accepted ||
    r.maxFootDriftM > 0.006 ||
    r.minHandClearanceM < 0.005 ||
    r.contactErrorM === null ||
    r.contactErrorM > collectionMotion.contactToleranceM
);
const sources = [];
function sourceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = dir + '/' + entry.name;
    if (entry.isDirectory()) sourceFiles(path);
    else if (/\.(ts|mjs)$/.test(entry.name)) sources.push(path);
  }
}
sourceFiles('src/models/common/character');
sourceFiles('scripts/animation');
sources.push(
  'src/tests/helpers/CollectionRig.ts',
  'public/resources/graphics/characters/Terr-A.rig'
);
writeFileSync(
  output,
  JSON.stringify(
    {
      schema: 1,
      revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      dirty: !!execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim(),
      sourceHashes: Object.fromEntries(
        sources
          .sort()
          .map((path) => [path, createHash('sha256').update(readFileSync(path)).digest('hex')])
      ),
      scope:
        'Actual Humanoit rig, boot positions and skinned hand/attachment geometry; not a visual rating or device benchmark.',
      profiles: actionMotions,
      collectionConstraints: collectionMotion,
      samples: results.length,
      failures: failures.length,
      results,
    },
    null,
    2
  ) + '\n'
);
console.log(JSON.stringify({ output, samples: results.length, failures: failures.length }));
if (failures.length) process.exitCode = 1;
