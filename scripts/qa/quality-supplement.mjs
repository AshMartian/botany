import fs from 'node:fs/promises';
import path from 'node:path';
import { motionObservations } from './telemetry.mjs';
const [dirArg, motionArg, uxArg, visualArg] = process.argv.slice(2);
if (!visualArg)
  throw Error('Usage: quality-supplement.mjs RUN_DIR MOTION_RUN_DIR UX_JSON VISUAL_JSON');
const dir = path.resolve(dirArg),
  motionDir = path.resolve(motionArg),
  current = JSON.parse(await fs.readFile(path.join(dir, 'provenance.json'), 'utf8')),
  source = JSON.parse(await fs.readFile(path.join(motionDir, 'provenance.json'), 'utf8'));
const files = [
  'src/services/RoverService.ts',
  'src/services/RoverVisualMotion.ts',
  'src/models/building/ProceduralBuildingBuilder.ts',
  'src/models/machines/GroundNavigation.ts',
  'src/models/machines/ServiceJobs.ts',
  'src/models/machines/Production.ts',
];
const comparisons = files.map((file) => ({
  file,
  recorded: source.sourceHashes[file],
  current: current.sourceHashes[file],
  same: !!source.sourceHashes[file] && source.sourceHashes[file] === current.sourceHashes[file],
}));
const compatible = comparisons.every((c) => c.same);
await fs.writeFile(
  path.join(dir, 'motion-compatibility.json'),
  JSON.stringify({ compatible, motionSource: path.relative(dir, motionDir), comparisons }, null, 2)
);
const telemetry = JSON.parse(await fs.readFile(path.join(motionDir, 'telemetry.json'), 'utf8'));
const motion = motionObservations(telemetry).map((o) => ({
  ...o,
  result: compatible ? o.result : 'unmeasured',
  evidence: [
    path.relative(dir, path.join(motionDir, 'telemetry.json')),
    'motion-compatibility.json',
  ],
  notes: `Recorded paid gameplay in ${path.basename(motionDir)}; renderer source compatibility ${compatible ? 'verified' : 'NOT verified'}. ${o.notes}`,
}));
const ux = JSON.parse(await fs.readFile(uxArg, 'utf8')),
  visual = JSON.parse(await fs.readFile(visualArg, 'utf8'));
await fs.writeFile(
  path.join(dir, 'observations.json'),
  JSON.stringify([...motion, ...ux, ...visual], null, 2)
);
console.log(
  JSON.stringify({ compatible, observations: motion.length + ux.length + visual.length })
);
