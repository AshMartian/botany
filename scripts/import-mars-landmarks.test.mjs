import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { convertMarsLandmarks, importMarsLandmarks, serializeMarsLandmarks } from './import-mars-landmarks.mjs';

const script = fileURLToPath(new URL('./import-mars-landmarks.mjs', import.meta.url));
const feature = (id = 1) => ({
  OBJECTID: id, name: 'Olympia Rupēs', center_lat: 81.02, center_lon: 150.72,
  diameter: 117.13, code: 'RU', type: 'Rupes, rupēs',
  link: 'http://planetarynames.wr.usgs.gov/Feature/4453', source: 'MARS_nomenclature_misc_March2019',
});
const source = { path: '/test/mapfeatures.json', sha256: 'a'.repeat(64) };

test('port order and serialization are deterministic and preserve official text and source fields', () => {
  const input = { spatialReference: { wkid: 3857 }, features: [feature(2), { ...feature(1), center_lon: 226.19749331 }] };
  const catalog = convertMarsLandmarks(input, source);
  assert.deepEqual(catalog.features.map(row => row.id), [1, 2]);
  assert.equal(catalog.features[0].longitude, -133.80250669);
  assert.equal(catalog.features[0].name, 'Olympia Rupēs');
  assert.equal(catalog.features[0].kind, 'Rupes');
  assert.equal(catalog.features[0].source, input.features[1].link);
  assert.deepEqual(input.features.map(row => row.OBJECTID), [2, 1]);
  assert.equal(serializeMarsLandmarks(catalog), serializeMarsLandmarks(convertMarsLandmarks(input, source)));
  assert.equal(serializeMarsLandmarks(catalog).endsWith('\n'), true);
  assert.deepEqual(JSON.parse(serializeMarsLandmarks(catalog)), catalog);
});

test('normalizes source east longitude aliases while leaving north-positive latitude unchanged', () => {
  const input = [0, 180, 226.19749331, 360].map((center_lon, index) => ({ ...feature(index + 1), center_lon }));
  const catalog = convertMarsLandmarks({ features: input }, source);
  assert.deepEqual(catalog.features.map(row => row.longitude), [0, -180, -133.80250669, 0]);
  assert.deepEqual(catalog.features.map(row => row.latitude), [81.02, 81.02, 81.02, 81.02]);
});

for (const [name, rows] of [
  ['duplicate ID', [feature(), feature()]],
  ['fractional ID', [{ ...feature(), OBJECTID: 1.5 }]],
  ['missing ID', [{ ...feature(), OBJECTID: undefined }]],
  ['NaN latitude', [{ ...feature(), center_lat: NaN }]],
  ['string latitude', [{ ...feature(), center_lat: '81.02' }]],
  ['out-of-range latitude', [{ ...feature(), center_lat: 91 }]],
  ['nonfinite longitude', [{ ...feature(), center_lon: Infinity }]],
  ['wrong source longitude convention', [{ ...feature(), center_lon: -5 }]],
  ['out-of-range longitude', [{ ...feature(), center_lon: 361 }]],
  ['nonfinite diameter', [{ ...feature(), diameter: NaN }]],
  ['zero diameter', [{ ...feature(), diameter: 0 }]],
  ['empty name', [{ ...feature(), name: '  ' }]],
  ['empty source layer', [{ ...feature(), source: '' }]],
  ['invalid type code', [{ ...feature(), code: 'unknown' }]],
  ['unsafe source link', [{ ...feature(), link: 'javascript:alert(1)' }]],
  ['unexpected source host', [{ ...feature(), link: 'https://example.com/Feature/4453' }]],
  ['not an object', [null]],
]) test(`rejects ${name} without silently dropping records`, () => {
  assert.throws(() => convertMarsLandmarks({ features: rows }, source));
});

test('rejects missing or empty selections and unknown provenance', () => {
  for (const document of [null, {}, { features: [] }, { features: {} }])
    assert.throws(() => convertMarsLandmarks(document, source));
  assert.throws(() => convertMarsLandmarks({ features: [feature()] }, { path: '/test', sha256: 'missing' }));
});

test('CLI regenerates and checks exact bytes, hashes the actual source, and preserves output on invalid data', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mars-landmark-import-'));
  try {
    const input = path.join(directory, 'source.json'), output = path.join(directory, 'compact.json');
    const bytes = JSON.stringify({ features: [feature()] });
    await writeFile(input, bytes);
    const result = await importMarsLandmarks({ input, output });
    assert.equal(result.count, 1);
    const before = await readFile(output, 'utf8');
    assert.equal(JSON.parse(before).provenance.sha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(spawnSync(process.execPath, [script, '--input', input, '--output', output, '--check']).status, 0);
    await writeFile(output, `${before} `);
    assert.equal(spawnSync(process.execPath, [script, '--input', input, '--output', output, '--check']).status, 1);
    await writeFile(output, before);
    await writeFile(input, JSON.stringify({ features: [{ ...feature(), center_lat: 92 }] }));
    assert.equal(spawnSync(process.execPath, [script, '--input', input, '--output', output]).status, 1);
    assert.equal(await readFile(output, 'utf8'), before);
    await assert.rejects(importMarsLandmarks({ input, output: input }), /different files/);
    assert.equal(spawnSync(process.execPath, [script, '--wat']).status, 1);
    assert.equal(spawnSync(process.execPath, [script, '--input']).status, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
