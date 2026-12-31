import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_INPUT =
  '/mnt/sammy/GameDev/Cybertruck Sim/Assets/Resources/patches/mapfeatures.json';
export const DEFAULT_OUTPUT = fileURLToPath(
  new URL('../src/models/navigation/mars-landmarks.json', import.meta.url)
);

function text(value, field, row) {
  if (typeof value !== 'string' || !value.trim())
    throw new TypeError(`Feature ${row}: ${field} must be nonempty text`);
  return value.trim();
}

function finite(value, field, row) {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new TypeError(`Feature ${row}: ${field} must be finite numeric data`);
  return value;
}

/** The legacy export's center fields are degrees; its polygon WKID is not used. */
export function convertMarsLandmarks(document, provenance) {
  if (!document || !Array.isArray(document.features) || !document.features.length)
    throw new TypeError('Expected a nonempty legacy features array');
  if (!provenance || typeof provenance.path !== 'string' || !provenance.path.trim())
    throw new TypeError('Source path is required');
  if (!/^[a-f0-9]{64}$/.test(provenance.sha256 ?? ''))
    throw new TypeError('Source SHA-256 is required');
  const ids = new Set();
  const layers = new Set();
  const features = document.features.map((row, index) => {
    const ordinal = index + 1;
    if (!row || typeof row !== 'object' || Array.isArray(row))
      throw new TypeError(`Feature ${ordinal}: expected an object`);
    const id = row.OBJECTID;
    if (!Number.isSafeInteger(id) || id <= 0 || ids.has(id))
      throw new RangeError(`Feature ${ordinal}: OBJECTID must be a unique positive safe integer`);
    ids.add(id);
    const latitude = finite(row.center_lat, 'center_lat', ordinal);
    const east = finite(row.center_lon, 'center_lon', ordinal);
    const diameterKm = finite(row.diameter, 'diameter', ordinal);
    if (latitude < -90 || latitude > 90)
      throw new RangeError(`Feature ${ordinal}: latitude outside [-90, 90]`);
    if (east < 0 || east > 360)
      throw new RangeError(`Feature ${ordinal}: source longitude outside [0, 360] east`);
    if (diameterKm <= 0)
      throw new RangeError(`Feature ${ordinal}: diameter must be positive kilometres`);
    const source = text(row.link, 'link', ordinal);
    const link = new URL(source);
    if (
      !['http:', 'https:'].includes(link.protocol) ||
      link.hostname !== 'planetarynames.wr.usgs.gov' ||
      !/^\/Feature\/\d+$/.test(link.pathname) ||
      link.username || link.password || link.search || link.hash
    )
      throw new RangeError(`Feature ${ordinal}: expected a USGS Gazetteer feature permalink`);
    const kindCode = text(row.code, 'code', ordinal);
    if (!/^[A-Z]{2}$/.test(kindCode))
      throw new RangeError(`Feature ${ordinal}: expected a two-letter feature type code`);
    layers.add(text(row.source, 'source', ordinal));
    return {
      id,
      name: text(row.name, 'name', ordinal),
      latitude,
      longitude: east === 360 ? 0 : east >= 180 ? east - 360 : east,
      diameterKm,
      kindCode,
      kind: text(row.type, 'type', ordinal).split(',')[0].trim(),
      source,
    };
  }).sort((a, b) => a.id - b.id);
  return {
    schemaVersion: 1,
    provenance: {
      path: provenance.path,
      sha256: provenance.sha256,
      legacyLayers: [...layers].sort(),
      coordinates: 'North-positive latitude; east-positive longitude normalized to [-180,180).',
      diameter: 'Kilometres, copied from the legacy diameter field.',
      scope: 'The original export is a selection, not a complete live Mars Gazetteer.',
    },
    features,
  };
}

export function serializeMarsLandmarks(catalog) {
  return `{
  "schemaVersion": ${catalog.schemaVersion},
  "provenance": ${JSON.stringify(catalog.provenance)},
  "features": [
${catalog.features.map(feature => `    ${JSON.stringify(feature)}`).join(',\n')}
  ]
}\n`;
}

export async function importMarsLandmarks({ input = DEFAULT_INPUT, output = DEFAULT_OUTPUT, check = false } = {}) {
  if (resolve(input) === resolve(output)) throw new Error('Input and output must be different files');
  const bytes = await readFile(input);
  const catalog = convertMarsLandmarks(JSON.parse(bytes.toString('utf8')), {
    path: resolve(input),
    sha256: createHash('sha256').update(bytes).digest('hex'),
  });
  const result = serializeMarsLandmarks(catalog);
  if (check) {
    if ((await readFile(output, 'utf8')) !== result)
      throw new Error('Generated Mars landmark data differs; rerun the importer');
  } else {
    await mkdir(dirname(resolve(output)), { recursive: true });
    const temporary = `${resolve(output)}.tmp-${process.pid}`;
    try {
      await writeFile(temporary, result, 'utf8');
      await rename(temporary, output);
    } finally {
      await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  return { count: catalog.features.length, bytes: Buffer.byteLength(result), output: resolve(output), checked: check };
}

export async function main(args = process.argv.slice(2)) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--help') {
      process.stdout.write('Import legacy Mars locations: node scripts/import-mars-landmarks.mjs [--input PATH] [--output PATH] [--check]\nInvalid records fail before the output is replaced. Source is read-only.\n');
      return;
    }
    if (argument === '--check') options.check = true;
    else if (argument === '--input' || argument === '--output') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`Missing path after ${argument}`);
      options[argument.slice(2)] = value;
    } else throw new Error(`Unknown option: ${argument}`);
  }
  process.stdout.write(`${JSON.stringify(await importMarsLandmarks(options))}\n`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
