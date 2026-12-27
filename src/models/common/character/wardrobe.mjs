import alea from 'alea';
const encoder = new TextEncoder(),
  decoder = new TextDecoder();
const dataView = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export const uniforms = {
  engineer: '#ec7842',
  botanist: '#48af88',
  medic: '#e8e4d4',
  surveyor: '#5ca5ce',
};
export const eclipse = {
  torso: 'eclipse',
  shoulder: 'rescue',
  pack: 'relay',
  pattern: 'plain',
  uniform: '#33334d',
  shell: '#8585ad',
  panel: '#1b1c32',
  accent: '#ae9cff',
  signal: '#d6aaff',
  trim: '#b0bade',
  joint: '#131323',
};
export const catalog = {
  profile: ['iman', 'teo', 'mei', 'elias', 'juno', 'ari'],
  hairStyle: ['crop', 'coil', 'bob', 'sweep', 'shaved'],
  torso: ['liner', 'shell', 'heavy', 'eclipse'],
  shoulder: ['light', 'guard', 'rescue'],
  pack: ['none', 'relay', 'tanks', 'cargo'],
  pattern: ['plain', 'slope', 'tile', 'dune'],
};
const hair = ['#31222a', '#9b5239', '#dcb580', '#514447', '#23212c', '#aab1bd'];
const skin = ['#834e3d', '#b77453', '#df9e71', '#f1c299', '#734435', '#d08d67'];
export function resident(seed, index, role) {
  const random = alea(JSON.stringify([seed, index]));
  const bytes = Uint8Array.from({ length: 24 }, () => Math.floor(random() * 256));
  const id = Array.from(bytes.slice(18), (n) => n.toString(16).padStart(2, '0')).join('');
  const pick = (a, i) => a[bytes[i] % a.length];
  const job = role || Object.keys(uniforms)[index % 4];
  if (!Object.hasOwn(uniforms, job)) throw Error('Unknown role');
  const face = Object.fromEntries(
    [
      'jawWidth',
      'eyeSpace',
      'chinLength',
      'browHeight',
      'noseWidth',
      'faceWidth',
      'eyeTilt',
      'cheekbone',
      'mouthWidth',
    ].map((key, i) => [key, (bytes[10 + i] % 49) - 24])
  );
  return {
    id,
    number: index + 1,
    role: job,
    profile: catalog.profile[(Math.floor(alea(seed)() * 6) + index) % 6],
    hairStyle: pick(catalog.hairStyle.slice(0, 4), 5),
    torso: pick(catalog.torso.slice(0, 3), 6),
    shoulder: pick(catalog.shoulder, 7),
    pack: pick(catalog.pack, 8),
    pattern: pick(catalog.pattern, 9),
    uniform: uniforms[job],
    shell: '#d9ddd5',
    panel: '#364553',
    accent: pick(['#ffc44e', '#e25f40', '#d2eff7'], 10),
    trim: '#c8cfcb',
    signal: '#62e5ec',
    joint: '#1b2432',
    skin: pick(skin, 0),
    hair: pick(hair, 1),
    height: (97 + (bytes[2] % 7)) / 100,
    width: (94 + (bytes[3] % 13)) / 100,
    cut: pick(['bob', 'bun'], 4),
    face,
    file: String(index + 1).padStart(3, '0') + '-' + job + '-' + id + '.glb',
  };
}

export function inspect(bytes) {
  const view = dataView(bytes);
  if (
    bytes.length < 24 ||
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.length ||
    view.getUint32(16, true) !== 0x4e4f534a
  )
    throw Error('Invalid GLB');
  const end = 20 + view.getUint32(12, true);
  const model = JSON.parse(decoder.decode(bytes.subarray(20, end)));
  if (
    !model.skins?.some((s) =>
      s.joints?.some((j) => /(^|[:/ _]|mixamorig)head$/i.test(model.nodes[j]?.name))
    ) ||
    !model.animations?.some((a) => a.channels?.length) ||
    !model.nodes.some((n) => n.skin != null && n.mesh != null)
  )
    throw Error('Expected a skinned character, Head and motion clips');
  if (
    [...(model.images ?? []), ...(model.buffers ?? [])].some(
      (m) => m.uri && !m.uri.startsWith('data:')
    )
  )
    throw Error('Expected self-contained GLB');
  return { model, end };
}
const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);

export function tones(r) {
  return {
    shell: r.shell,
    satin: r.shell,
    cloth: r.uniform,
    accent: r.accent,
    trim: r.trim,
    signal: r.signal,
    joint: r.joint,
    panel: r.panel,
    crop: r.hair,
    coil: r.hair,
    bob: r.hair,
    sweep: r.hair,
    brow: r.hair,
  };
}
export function visible(part, r) {
  if (!part) return true;
  const [category, value] = part.split(':');
  return r[category === 'hair' ? 'hairStyle' : category] === value;
}
// The master contains interchangeable primitives bound to one rig. A game
// export should never upload textures or vertices for an unequipped piece.
export function dress(source, r) {
  const { model, end } = inspect(source);
  if (!model.asset.generator?.startsWith('Terraform Together • Aster'))
    throw Error('Expected an Aster fitting master');
  const colors = tones(r);
  const mesh = model.meshes[0];
  mesh.primitives = mesh.primitives.filter((p) => visible(p.extras.part, r));
  const accessors = [],
    materials = [],
    textures = [],
    images = [],
    views = [],
    buffers = [];
  let size = 0;
  const compact = (old, list, convert) => {
    const ids = new Map();
    return (id) => {
      if (!ids.has(id)) {
        const item = old[id];
        convert(item);
        ids.set(id, list.push(item) - 1);
      }
      return ids.get(id);
    };
  };
  const view = compact(model.bufferViews, views, (item) => {
    const start = end + 8 + item.byteOffset;
    const chunk = source.subarray(start, start + item.byteLength);
    if (chunk.length !== item.byteLength) throw Error('Truncated master');
    item.byteOffset = size;
    buffers.push(chunk);
    size += (chunk.length + 3) & ~3;
  });
  const acc = compact(model.accessors, accessors, (a) => {
    a.bufferView = view(a.bufferView);
  });
  const image = compact(model.images, images, (i) => {
    i.bufferView = view(i.bufferView);
  });
  const texture = compact(model.textures, textures, (t) => {
    t.source = image(t.source);
  });
  const material = compact(model.materials, materials, (m) => {
    const p = m.pbrMetallicRoughness;
    if (colors[m.name]) p.baseColorFactor = [...rgb(colors[m.name]), 1];
    if (m.name === 'signal') m.emissiveFactor = rgb(r.signal);
    if (m.name === 'cloth')
      p.baseColorTexture.index = model.textures.findIndex((t) => t.name === r.pattern);
    if (p.metallicRoughnessTexture)
      p.metallicRoughnessTexture.index = texture(p.metallicRoughnessTexture.index);
    if (p.baseColorTexture) p.baseColorTexture.index = texture(p.baseColorTexture.index);
  });
  for (const p of mesh.primitives) {
    p.material = material(p.material);
    p.indices = acc(p.indices);
    for (const k in p.attributes) p.attributes[k] = acc(p.attributes[k]);
  }
  for (const s of model.skins) s.inverseBindMatrices = acc(s.inverseBindMatrices);
  for (const clip of model.animations)
    for (const s of clip.samplers) {
      s.input = acc(s.input);
      s.output = acc(s.output);
    }
  Object.assign(model, { accessors, materials, textures, images, bufferViews: views });
  model.buffers[0].byteLength = size;
  const scene = model.scenes[0];
  // glTF applies transforms via joints. Keep the skinned mesh at scene root.
  scene.nodes = [
    ...scene.nodes.filter((id) => model.nodes[id].skin != null),
    model.nodes.push({
      name: 'Crew ' + r.id,
      scale: [r.width, r.height, r.width],
      children: scene.nodes.filter((id) => model.nodes[id].skin == null),
    }) - 1,
  ];
  model.asset.extras = { colonist: r };
  const json = encoder.encode(JSON.stringify(model));
  const padded = (json.length + 3) & ~3;
  const result = new Uint8Array(28 + padded + size);
  const header = dataView(result);
  result.set(source.subarray(0, 20));
  header.setUint32(8, result.length, true);
  header.setUint32(12, padded, true);
  header.setUint32(20 + padded, size, true);
  header.setUint32(24 + padded, 0x004e4942, true);
  result.fill(32, 20, 20 + padded);
  result.set(json, 20);
  buffers.forEach((chunk, i) => result.set(chunk, 28 + padded + views[i].byteOffset));
  return result;
}
