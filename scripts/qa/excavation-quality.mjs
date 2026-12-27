import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
export const EXCAVATION_SOURCE_SCOPE = [
  'src/models/terrain/VolumeKernel.ts',
  'src/models/terrain/VolumeTypes.ts',
  'src/models/terrain/ExcavationState.ts',
  'src/models/terrain/ExcavationOperations.ts',
  'src/models/terrain/TerrainMaterial.ts',
  'src/models/terrain/TerrainRayPicker.ts',
  'src/services/ExcavationService.ts',
  'src/services/interactionHandlers/VolumetricExcavationHandler.ts',
  'src/services/RoverService.ts',
  'src/services/PolarIceCollector.ts',
  'src/models/machines/Production.ts',
  'src/stores/productionStore.ts',
  'src/models/playerSelf/Camera.ts',
];
const required = [
  'normal-input-changes-solid-and-inventory',
  'scoop-cooldown-does-not-double-grant',
  'second-cut-extends-persisted-rock',
  'entered-below-surface',
  'retained-solid-ceiling',
  'reload-retains-cuts-and-yield',
  'no-browser-errors',
];
export async function scoreExcavation(report, root = process.cwd()) {
  const gates = required.map((id) => ({
    id,
    pass: report.assertions?.some((a) => a.id === id && a.pass === true) === true,
  }));
  const last = report.milestones?.findLast((m) => m.name === '06-horizontal-workface');
  const regolith = last?.items
    ?.filter((i) => i.id === 'regolith')
    .reduce((s, i) => s + i.quantity, 0);
  gates.push({
    id: 'exact-volume-yield',
    pass:
      !!last &&
      regolith === Math.floor(last.excavation.removedVolume / 4) &&
      Math.abs(last.excavation.manualRemainder - (last.excavation.removedVolume - regolith * 4)) <
        1e-5,
  });
  const stale = [];
  for (const file of EXCAVATION_SOURCE_SCOPE) {
    const hash = await fs
      .readFile(path.join(root, file))
      .then((b) => crypto.createHash('sha256').update(b).digest('hex'))
      .catch(() => null);
    if (!hash || hash !== report.sourceHashes?.[file]) stale.push(file);
  }
  gates.push({ id: 'current-excavation-source', pass: stale.length === 0, stale });
  return {
    scope:
      'Normal-input cave mechanics and excavation-source freshness; not an overall game quality rating',
    passed: gates.filter((g) => g.pass).length,
    measured: gates.length,
    failed: gates.filter((g) => !g.pass).length,
    gates,
    unmeasured: [
      'Human novice comprehension',
      'Physical devices/Safari',
      'High-quality shadow rendering',
      'Large-colony frame budget',
      'Underground ore discovery and dedicated ore reserves',
    ],
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const file = path.resolve(process.argv[2] || 'playtest-results/excavation/fresh-08/report.json');
  const report = JSON.parse(await fs.readFile(file, 'utf8'));
  const score = await scoreExcavation(report, process.argv[3] || process.cwd());
  await fs.writeFile(path.join(path.dirname(file), 'quality.json'), JSON.stringify(score, null, 2));
  const rows = score.gates
    .map(
      (g) => `<li class="${g.pass ? 'pass' : 'fail'}">${g.pass ? 'PASS' : 'FAIL'} · ${g.id}</li>`
    )
    .join('');
  await fs.writeFile(
    path.join(path.dirname(file), 'quality.html'),
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Physical cave acceptance</title><style>body{max-width:1000px;margin:32px auto;padding:0 20px;background:#101d28;color:#dcecf3;font:16px/1.6 system-ui}img{width:100%;border:1px solid #6b8491}li{margin:8px 0}.pass{color:#9cdbb0}.fail{color:#ffad9e}a{color:#9ed9ed}figure{margin:28px 0}figcaption{font-size:14px}code{overflow-wrap:anywhere}</style><h1>Physical cave acceptance: ${score.passed}/${score.measured} gates</h1><p>${score.scope}.</p><p>Fresh save, normal keyboard and pointer input, real time, accepted inventory grants. Original snapshots, video and source hashes accompany this page.</p><ul>${rows}</ul><figure><img src="03-physical-entrance.png" alt="Cave opening blends into surrounding terrain"><figcaption>Opening: intact surfaces share the native terrain material and coordinates.</figcaption></figure><figure><img src="06-horizontal-workface.png" alt="Terr-A standing inside an excavated tunnel"><figcaption>Underground: procedural rock grain and triplanar walls under a retained ceiling.</figcaption></figure><figure><img src="07-reloaded-geometry.png" alt="Excavation retained after reload"><figcaption>The same terrain and inventory restored after reload.</figcaption></figure><p><a href="report.json">Raw observations</a> · <a href="quality.json">Machine-readable gates</a> · <a href="save.json">Final save</a></p><p>Unmeasured: ${score.unmeasured.join('; ')}.</p></html>`
  );
  console.log(JSON.stringify(score, null, 2));
  if (score.failed) process.exitCode = 1;
}
