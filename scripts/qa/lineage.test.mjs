import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyLineage, CORE_FILES } from './lineage.mjs';
async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lineage-')),
    input = path.join(dir, 'input.json');
  await fs.writeFile(input, 'original');
  const hashes = Object.fromEntries(CORE_FILES.map((f) => [f, 'a'.repeat(64)]));
  await fs.writeFile(
    path.join(dir, 'report.json'),
    JSON.stringify({ label: 'paid', continuedFrom: input })
  );
  await fs.writeFile(
    path.join(dir, 'provenance.json'),
    JSON.stringify({
      sourceHashes: hashes,
      inputSaveSha256: crypto.createHash('sha256').update('original').digest('hex'),
    })
  );
  return { dir, input, hashes };
}
test('verifies exact recorded input and source compatibility', async () => {
  const { dir } = await fixture();
  try {
    assert.equal((await verifyLineage(dir)).result, 'pass');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test('save edits cannot pass checkpoint integrity', async () => {
  const { dir, input } = await fixture();
  try {
    await fs.writeFile(input, 'changed');
    const r = await verifyLineage(dir);
    assert.equal(r.result, 'fail');
    assert(r.errors.some((e) => e.includes('hash changed')));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
test('missing core evidence cannot pass', async () => {
  const { dir } = await fixture();
  try {
    const p = JSON.parse(await fs.readFile(path.join(dir, 'provenance.json'), 'utf8'));
    delete p.sourceHashes[CORE_FILES[0]];
    await fs.writeFile(path.join(dir, 'provenance.json'), JSON.stringify(p));
    assert.equal((await verifyLineage(dir)).result, 'fail');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('detects changed authority code across two intact saved checkpoints', async () => {
  const parent = await fixture(),
    child = await fixture();
  try {
    const report = JSON.parse(await fs.readFile(path.join(child.dir, 'report.json'), 'utf8'));
    report.continuationEvidence = { report: path.join(parent.dir, 'report.json') };
    await fs.writeFile(path.join(child.dir, 'report.json'), JSON.stringify(report));
    const p = JSON.parse(await fs.readFile(path.join(parent.dir, 'provenance.json'), 'utf8'));
    p.sourceHashes[CORE_FILES[0]] = 'b'.repeat(64);
    await fs.writeFile(path.join(parent.dir, 'provenance.json'), JSON.stringify(p));
    const result = await verifyLineage(child.dir);
    assert.equal(result.result, 'fail');
    assert(result.errors.some((e) => e.includes('source differs')));
  } finally {
    await fs.rm(parent.dir, { recursive: true, force: true });
    await fs.rm(child.dir, { recursive: true, force: true });
  }
});
