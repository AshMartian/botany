#!/usr/bin/env node
/**
 * Audits that every icon registered in ItemIconRegistry.ts exists on disk under
 * public/resources/graphics/textures/items/ and is a valid non-empty square JPEG or SVG.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const REGISTRY_PATH = path.join(ROOT_DIR, 'src/models/inventory/ItemIconRegistry.ts');
const ICONS_DIR = path.join(ROOT_DIR, 'public/resources/graphics/textures/items');

function readJpegDimensions(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd8 || marker === 0xd9) continue;
    if (offset + 2 > buf.length) break;
    const len = buf.readUInt16BE(offset);
    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3 ||
      marker === 0xc5 ||
      marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb ||
      marker === 0xcd ||
      marker === 0xce ||
      marker === 0xcf
    ) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      return { width, height };
    }
    offset += len;
  }
  return null;
}

const source = fs.readFileSync(REGISTRY_PATH, 'utf8');
const stems = new Map([['unknown', 'jpg']]);
for (const match of source.matchAll(
  /fileStem:\s*'([a-z0-9_]+)'(?:,\s*fileExtension:\s*'(jpg|svg)')?/g
)) {
  stems.set(match[1], match[2] ?? 'jpg');
}

const errors = [];
let checked = 0;

for (const [stem, extension] of stems) {
  const filePath = path.join(ICONS_DIR, `${stem}.${extension}`);
  if (!fs.existsSync(filePath)) {
    errors.push(`Missing icon file: public/resources/graphics/textures/items/${stem}.${extension}`);
    continue;
  }
  const buf = fs.readFileSync(filePath);
  if (extension === 'svg') {
    const svg = buf.toString('utf8');
    const viewBox = svg.match(/viewBox="([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)"/);
    if (
      buf.length < 100 ||
      !svg.includes('<svg') ||
      !viewBox ||
      Number(viewBox[3]) <= 0 ||
      Number(viewBox[3]) !== Number(viewBox[4])
    ) {
      errors.push(`Icon file is not a non-empty square SVG: ${stem}.svg`);
    } else checked++;
    continue;
  }
  if (buf.length < 512) {
    errors.push(`Icon file looks empty or corrupt (${buf.length} bytes): ${stem}.jpg`);
    continue;
  }
  const dims = readJpegDimensions(buf);
  if (!dims) {
    errors.push(`Icon file is not a valid JPEG: ${stem}.jpg`);
    continue;
  }
  if (dims.width !== dims.height) {
    errors.push(`Icon file is not square (${dims.width}x${dims.height}): ${stem}.jpg`);
    continue;
  }
  checked += 1;
}

if (errors.length > 0) {
  console.error('Icon audit failed:\n' + errors.map((e) => `  ✗ ${e}`).join('\n'));
  process.exit(1);
}

console.log(`✓ Icon audit passed: ${checked}/${stems.size} square JPEG/SVG icons verified.`);
