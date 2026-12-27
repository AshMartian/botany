import { hullNormal } from './TerrAFinish';
import { inspect } from './wardrobe.mjs';
import { readFrame } from './Workshop';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { fabricate, coatings, fittedFrame, socketOffsets, type Frame } from './TerrAShell';

// The offline rig contains the Humanoit-reduced hierarchy and animation data.
// Geometry comes from the same recipe and lofts as the live actor.
export function exportRobot(template: Uint8Array, d: Frame): Uint8Array<ArrayBuffer> {
  const header = new DataView(template.buffer, template.byteOffset, template.length);
  const split = 4 + header.getUint32(0, true);
  const model = JSON.parse(new TextDecoder().decode(template.subarray(4, split)));
  const chunks: Uint8Array[] = [new Uint8Array(template.subarray(split))];
  let offset = chunks[0].length;
  if (model.buffers[0].byteLength !== offset) throw Error('Invalid Terr-A animation rig');
  const bones = new Map<string, number>();
  model.skins[0].joints.forEach((id: number, i: number) =>
    bones.set(model.nodes[id].name.replace(/^mixamorig/, ''), i)
  );
  // The template stores packed float32 translations, including constant
  // keys. Shift the rest node and every motion without touching the template.
  const binary = new DataView(chunks[0].buffer);
  const byteOffset = (a: { bufferView: number; byteOffset?: number }) =>
    (model.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0);
  const skin = model.skins[0];
  const inverse = byteOffset(model.accessors[skin.inverseBindMatrices]);
  for (const [name, metres] of Object.entries(socketOffsets(d))) {
    const index = bones.get(name);
    const parent = bones.get(name.endsWith('Shoulder') ? 'Spine2' : 'Hips');
    if (index == null || parent == null) throw Error('Missing socket ' + name);
    const dx = metres * binary.getFloat32(inverse + parent * 64, true);
    const id = skin.joints[index];
    model.nodes[id].translation[0] += dx;
    for (const clip of model.animations) {
      for (const { target, sampler } of clip.channels) {
        if (target.path !== 'translation' || target.node !== id) continue;
        const output = model.accessors[clip.samplers[sampler].output];
        const start = byteOffset(output);
        for (let i = 0; i < output.count; i++) {
          const at = start + i * 12;
          binary.setFloat32(at, binary.getFloat32(at, true) + dx, true);
        }
        if (output.min) output.min[0] = Math.fround(output.min[0] + dx);
        if (output.max) output.max[0] = Math.fround(output.max[0] + dx);
      }
    }
  }
  const primitives = [];
  function append(values: number[], width: number, integer = false, bounds = false) {
    const bytes = integer ? new Uint16Array(values) : new Float32Array(values);
    const bufferView =
      model.bufferViews.push({
        buffer: 0,
        target: width === 1 ? 34963 : 34962,
        byteOffset: offset,
        byteLength: bytes.byteLength,
      }) - 1;
    chunks.push(new Uint8Array(bytes.buffer));
    offset += (bytes.byteLength + 3) & ~3;
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    if (bounds)
      for (let i = 0; i < bytes.length; i++) {
        const j = i % 3;
        min[j] = Math.min(min[j], bytes[i]);
        max[j] = Math.max(max[j], bytes[i]);
      }
    return (
      model.accessors.push({
        bufferView,
        componentType: integer ? 5123 : 5126,
        count: values.length / width,
        type: width === 1 ? 'SCALAR' : 'VEC' + width,
        ...(bounds ? { min, max } : {}),
      }) - 1
    );
  }
  const uri = hullNormal(d.finish);
  const normal = Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  const imageView =
    model.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: normal.length }) - 1;
  chunks.push(normal);
  offset += (normal.length + 3) & ~3;
  model.images = [{ bufferView: imageView, mimeType: 'image/png' }];
  model.textures = [{ source: 0 }];
  model.materials = [];
  const palette = coatings(d);
  for (const [channel, batch] of fabricate(d, bones)) {
    const [hex, metallicFactor, roughnessFactor] = palette[channel];
    const color = Color3.FromHexString(hex).toLinearSpace();
    const material =
      model.materials.push({
        name: channel,
        ...(channel === 'paint' ? { normalTexture: { index: 0 } } : {}),
        pbrMetallicRoughness: {
          baseColorFactor: [...color.asArray(), 1],
          metallicFactor,
          roughnessFactor,
        },
        emissiveFactor: color.scale(channel === 'light' ? 1 : 0.16).asArray(),
      }) - 1;
    primitives.push({
      material,
      indices: append(batch.indices, 1, true),
      attributes: {
        POSITION: append(batch.positions, 3, false, true),
        NORMAL: append(batch.normals, 3),
        ...(batch.uvs ? { TEXCOORD_0: append(batch.uvs, 2) } : {}),
        JOINTS_0: append(batch.joints, 4, true),
        WEIGHTS_0: append(batch.weights, 4),
      },
    });
  }
  model.asset.extras = { terrA: d };
  model.meshes = [{ name: 'Terr-A', primitives }];
  model.scenes[0].nodes.push(model.nodes.push({ name: 'Terr-A', mesh: 0, skin: 0 }) - 1);
  model.buffers[0].byteLength = offset;
  const json = new TextEncoder().encode(JSON.stringify(model));
  const size = (json.length + 3) & ~3;
  const result = new Uint8Array(28 + size + offset);
  const view = new DataView(result.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, result.length, true);
  view.setUint32(12, size, true);
  view.setUint32(16, 0x4e4f534a, true);
  result.fill(32, 20, 20 + size);
  result.set(json, 20);
  view.setUint32(20 + size, offset, true);
  view.setUint32(24 + size, 0x004e4942, true);
  let cursor = 28 + size;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += (chunk.length + 3) & ~3;
  }
  return result;
}

// Read only the appearance recipe. Never merge arbitrary GLB extras into a save.
export function readRobot(bytes: Uint8Array, allowed: Parameters<typeof fittedFrame>[1]) {
  const { model } = inspect(bytes);
  const source = (model as { asset?: { extras?: { terrA?: Frame } } }).asset?.extras?.terrA;
  return readFrame(source, allowed);
}
