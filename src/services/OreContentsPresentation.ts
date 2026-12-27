import { Color3, Mesh, MeshBuilder, StandardMaterial, TransformNode } from '@babylonjs/core';
import { createOreModel, isOreItem, type OreItemId } from '@/models/inventory/OreModels';
const ORES: OreItemId[] = ['iron_ore', 'silica_ore'];
const DIGITS = [
  'abcdef',
  'bc',
  'abdeg',
  'abcdg',
  'bcfg',
  'acdfg',
  'acdefg',
  'abc',
  'abcdefg',
  'abcdfg',
];
/** Sealed storage inspection windows contain a material sample and exact buffered count.
 * The sample is a contents label, never an additional inventory unit. */
export function createOreStorageContents(
  parent: TransformNode,
  stock: Readonly<Record<string, number>>
) {
  const scene = parent.getScene(),
    root = new TransformNode(`${parent.name}_ore_contents`, scene);
  const quantities = Object.fromEntries(
    ORES.map((id) => [id, Math.max(0, Math.floor(stock[id] ?? 0))])
  );
  root.metadata = { presentationOnly: true, inventoryScope: 'buffered-stock', quantities };
  const materials: StandardMaterial[] = [];
  const finish = (suffix: string, hex: string) => {
    const m = new StandardMaterial(`${root.name}_${suffix}`, scene);
    m.diffuseColor = Color3.FromHexString(hex);
    m.specularColor = new Color3(0.1, 0.1, 0.1);
    materials.push(m);
    return m;
  };
  const frame = finish('inspection_frame', '#26333d'),
    number = finish('count', '#c7e9e8'),
    glass = finish('glass', '#b4d9e4');
  glass.alpha = 0.15;
  const box = (
    node: TransformNode,
    name: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    material: StandardMaterial
  ) => {
    const m = MeshBuilder.CreateBox(
      `${node.name}_${name}`,
      { width: w, height: h, depth: d },
      scene
    );
    m.parent = node;
    m.position.set(x, y, z);
    m.material = material;
    m.isPickable = false;
    return m;
  };
  for (const [id, index] of ORES.map((id, index) => [id, index] as const)) {
    const quantity = quantities[id];
    if (!quantity) continue;
    const window = new TransformNode(`${root.name}_${id}_inspection`, scene);
    window.parent = root;
    window.metadata = { oreItemId: id, quantity, representation: 'material-sample-with-count' };
    const frameParts = [box(window, 'back', 0, 0.43, 0, 0.62, 0.34, 0.025, frame)];
    for (const side of [-1, 1]) {
      frameParts.push(
        box(window, 'rim_x' + side, side * 0.31, 0.43, 0.13, 0.025, 0.35, 0.25, frame)
      );
      frameParts.push(
        box(window, 'rim_y' + side, 0, 0.43 + side * 0.17, 0.13, 0.64, 0.025, 0.25, frame)
      );
    }
    const batch = Mesh.MergeMeshes(frameParts, true, true);
    if (batch) {
      batch.parent = window;
      batch.isPickable = false;
    }
    const sample = createOreModel(id, window.name, scene);
    sample.parent = window;
    sample.scaling.setAll(0.2);
    sample.position.set(0, 0.29, 0.07);
    box(window, 'glass', 0, 0.43, 0.255, 0.6, 0.32, 0.01, glass);
    const parts: Mesh[] = [];
    const text = String(quantity),
      advance = 0.041,
      start = (-(text.length - 1) * advance) / 2;
    const segments = {
      a: [0, 0.027, 0.028, 0.005],
      b: [0.015, 0.014, 0.005, 0.023],
      c: [0.015, -0.014, 0.005, 0.023],
      d: [0, -0.027, 0.028, 0.005],
      e: [-0.015, -0.014, 0.005, 0.023],
      f: [-0.015, 0.014, 0.005, 0.023],
      g: [0, 0, 0.028, 0.005],
    };
    for (let i = 0; i < text.length; i++)
      for (const segment of DIGITS[Number(text[i])]) {
        const [x, y, w, h] = segments[segment as keyof typeof segments];
        parts.push(
          box(
            window,
            'digit' + i + segment,
            -(start + i * advance + x),
            0.555 + y,
            0.266,
            w,
            h,
            0.004,
            number
          )
        );
      }
    const count = Mesh.MergeMeshes(parts, true, true);
    if (count) {
      count.parent = window;
      count.isPickable = false;
      count.metadata = { oreCount: quantity, itemId: id };
    }
    window.position.set(index === 0 ? -0.85 : 0.85, 0, 1.08);
  }
  root.parent = parent;
  root.onDisposeObservable.addOnce(() => materials.forEach((m) => m.dispose(false, false)));
  return root;
}
/** Terr-D's open bed shows one raw-rock model for every committed cargo unit (max4). */
export function createOreRoverContents(parent: TransformNode, itemId: string, quantity: number) {
  if (!isOreItem(itemId) || quantity <= 0) return;
  const root = new TransformNode(`${parent.name}_ore_cargo`, parent.getScene());
  root.parent = parent;
  root.metadata = { presentationOnly: true, inventoryScope: 'onboard-cargo', itemId, quantity };
  for (let i = 0; i < Math.min(4, Math.floor(quantity)); i++) {
    const sample = createOreModel(itemId, `${root.name}_${i}`, parent.getScene());
    sample.parent = root;
    sample.scaling.setAll(0.42);
    sample.position.set(i % 2 === 0 ? -0.34 : 0.34, 0.88, i < 2 ? -0.12 : 0.65);
    sample.rotation.y = i * 0.7;
  }
  return root;
}
