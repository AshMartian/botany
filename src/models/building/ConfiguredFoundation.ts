import {
  Mesh,
  RawTexture,
  Texture,
  PBRMaterial,
  VertexData,
  Color3,
  MeshBuilder,
  Scene,
  TransformNode,
} from '@babylonjs/core';
import {
  normalizeFoundation,
  FOUNDATION_DECK_HEIGHT,
  type FoundationFootprint,
} from './FoundationFootprint';
import { padTriangles, signedArea, type PolygonPad } from './PadPolygon';

import { detailSurface, surfaceTile } from '../scene/SurfaceMaterials';

// One repeating cast with a narrow control joint. Retain the same grain scale
// across every size and winding, independent of the number of triangles.
const casts = new WeakMap<Scene, RawTexture>();
function concreteTile(scene: Scene) {
  const existing = casts.get(scene);
  if (existing) return existing;
  const pixels = surfaceTile('stone');
  const side = Math.sqrt(pixels.length / 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const x = (i / 4) % side,
      y = Math.floor(i / 4 / side);
    const joint = x === 0 || y === 0;
    const shade = joint ? 108 : Math.min(255, 224 + (128 - pixels[i + 2]) * 0.68);
    pixels.set([shade, shade, shade, 255], i);
  }
  const texture = RawTexture.CreateRGBATexture(pixels, side, side, scene, true, false);
  texture.name = 'cast concrete / 3m';
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
  casts.set(scene, texture);
  return texture;
}

function castSlab(f: PolygonPad, prefix: string, scene: Scene) {
  const mesh = new Mesh(prefix + '_deck', scene);
  const data = new VertexData();
  const points = f.points,
    n = points.length;
  const h = FOUNDATION_DECK_HEIGHT;
  const xyz = points.flatMap((p) => [p.x, h, p.z]).concat(points.flatMap((p) => [p.x, 0, p.z]));
  const indices: number[] = [];
  for (const [a, b, c] of padTriangles(points)) indices.push(a, b, c, n + c, n + b, n + a);
  // Duplicate side vertices for sharp, flat-shaded edges.
  const forward = signedArea(points) > 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n,
      a = points[forward ? i : j],
      b = points[forward ? j : i],
      k = xyz.length / 3;
    xyz.push(a.x, h, a.z, a.x, 0, a.z, b.x, 0, b.z, b.x, h, b.z);
    indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(xyz, indices, normals);
  data.positions = xyz;
  data.indices = indices;
  data.normals = normals;
  data.applyToMesh(mesh);
  return mesh;
}
/** Sized foundations retain a clear 0.32m supporting deck and visible perimeter. */
export function createConfiguredFoundation(
  value: FoundationFootprint,
  prefix: string,
  scene: Scene
): TransformNode {
  const f = normalizeFoundation(value),
    root = new TransformNode(`${prefix}_root`, scene);
  const deck = new PBRMaterial(`${prefix}_deck_material`, scene);
  deck.albedoColor = Color3.FromHexString('#adaea9').toLinearSpace();
  deck.metallic = 0;
  deck.roughness = 0.92;
  deck.albedoTexture = concreteTile(scene);
  detailSurface(deck, 'paving');
  const trim = new PBRMaterial(`${prefix}_rim_material`, scene);
  trim.albedoColor = Color3.FromHexString('#da9f38').toLinearSpace();
  trim.metallic = 0.31;
  trim.roughness = 0.61;
  detailSurface(trim, 'casting');
  const panel =
    f.shape === 'polygon'
      ? castSlab(f, prefix, scene)
      : f.shape === 'rectangle'
        ? MeshBuilder.CreateBox(
            `${prefix}_deck`,
            { width: f.width, depth: f.depth, height: 0.32 },
            scene
          )
        : MeshBuilder.CreateCylinder(
            `${prefix}_deck`,
            { diameter: 1, height: 0.32, tessellation: 96 },
            scene
          );
  if (f.shape === 'round') {
    panel.scaling.x = f.width;
    panel.scaling.z = f.depth;
  }
  if (f.shape !== 'polygon') panel.position.y = 0.16;
  const positions = panel.getVerticesData('position');
  if (positions) {
    const uv: number[] = [];
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i] * panel.scaling.x,
        z = positions[i + 2] * panel.scaling.z;
      uv.push(0.5 + x / 3, 0.5 + z / 3);
    }
    panel.setVerticesData('uv', uv);
  }
  panel.parent = root;
  panel.material = deck;
  panel.checkCollisions = true;
  // Thin perimeter markings leave the usable deck unobstructed.
  const inset = f.shape === 'polygon' ? 1 : 0.98;
  const points =
    f.shape === 'polygon'
      ? f.points.map((p) => [p.x, p.z])
      : f.shape === 'rectangle'
        ? [
            [-f.width / 2, -f.depth / 2],
            [f.width / 2, -f.depth / 2],
            [f.width / 2, f.depth / 2],
            [-f.width / 2, f.depth / 2],
          ]
        : Array.from({ length: 64 }, (_, i) => [
            (f.width / 2) * Math.cos((i * Math.PI) / 32),
            (f.depth / 2) * Math.sin((i * Math.PI) / 32),
          ]);
  points.forEach(([x, z], i) => {
    const [nx, nz] = points[(i + 1) % points.length],
      length = Math.hypot(nx - x, nz - z);
    const edge = MeshBuilder.CreateBox(
      `${prefix}_rim_${i}`,
      { width: length, depth: 0.07, height: 0.015 },
      scene
    );
    edge.position.set(((x + nx) / 2) * inset, 0.3275, ((z + nz) / 2) * inset);
    edge.rotation.y = -Math.atan2(nz - z, nx - x);
    edge.material = trim;
    edge.parent = root;
    edge.isPickable = false;
  });
  return root;
}
