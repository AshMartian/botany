import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
export const CORE_FILES = [
  'src/models/machines/Production.ts',
  'src/models/machines/HaulJob.ts',
  'src/models/machines/ServiceJobs.ts',
  'src/models/machines/Irrigation.ts',
  'src/models/machines/Trade.ts',
  'src/models/machines/MaterialAccess.ts',
  'src/models/building/BuildRegistry.ts',
  'src/models/building/CraftingRecipe.ts',
  'src/stores/productionStore.ts',
  'src/stores/colonyStore.ts',
  'src/stores/inventoryStore.ts',
  'src/stores/buildingStore.ts',
];
export async function verifyLineage(dir) {
  const nodes = [],
    errors = [],
    seen = new Set();
  let current = path.resolve(dir),
    reference;
  while (current) {
    if (seen.has(current)) {
      errors.push('Cyclic checkpoint ancestry');
      break;
    }
    seen.add(current);
    let report, provenance;
    try {
      report = JSON.parse(await fs.readFile(path.join(current, 'report.json'), 'utf8'));
      provenance = JSON.parse(await fs.readFile(path.join(current, 'provenance.json'), 'utf8'));
    } catch (e) {
      errors.push('Missing or invalid run evidence: ' + current);
      break;
    }
    const row = {
      label: report.label,
      report: path.join(current, 'report.json'),
      completed: !!report.completed,
      input: report.continuedFrom,
      hashVerified: false,
      coreCompatible: true,
    };
    if (!reference) reference = provenance.sourceHashes;
    for (const file of CORE_FILES)
      if (
        !reference?.[file] ||
        !provenance.sourceHashes?.[file] ||
        reference[file] !== provenance.sourceHashes[file]
      ) {
        row.coreCompatible = false;
        errors.push(report.label + ': economy/authority source differs or is absent: ' + file);
      }
    if (report.continuedFrom) {
      try {
        const data = await fs.readFile(path.resolve(report.continuedFrom));
        const actual = crypto.createHash('sha256').update(data).digest('hex');
        row.hashVerified = !!provenance.inputSaveSha256 && actual === provenance.inputSaveSha256;
        if (!row.hashVerified)
          errors.push(report.label + ': input-save hash changed or is missing');
      } catch {
        errors.push(report.label + ': input save unavailable');
      }
    } else errors.push(report.label + ': paid continuation lacks an input save');
    nodes.push(row);
    const parent = report.continuationEvidence?.report;
    current = parent ? path.dirname(path.resolve(parent)) : null;
  }
  return {
    version: 1,
    result: errors.length ? 'fail' : 'pass',
    scope:
      'Exact input-save byte hashes and unchanged listed economy/authority sources across recorded continuation segments; baseline gameplay claims require their own prior evidence.',
    coreFiles: CORE_FILES,
    nodes,
    errors,
  };
}
