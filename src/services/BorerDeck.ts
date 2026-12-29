import { Color3, Mesh, StandardMaterial, VertexData, type Scene } from '@babylonjs/core';
import { orePointInFrame, orePointToEngine } from '@/models/terrain/OreCoordinates';
import type { BorerState } from '@/models/machines/Borer';

type Point = [number, number, number];
const APRON = 1.85;

/** The cylindrical cutter also undercuts the lip of the portal. Bridge it
 * back to the undisturbed surface with a short steel landing. */
export function boreLanding(b: BorerState) {
  const [entry, first] = b.trail;
  if (!first) return;
  const dx = first.x - entry.x,
    dz = first.z - entry.z;
  const length = Math.hypot(dx, dz);
  const fx = dx / length,
    fz = dz / length;
  const grade = (first.y - entry.y) / length;
  return {
    fx,
    fz,
    height(x: number, z: number, top: number) {
      const a = x - entry.x,
        c = z - entry.z;
      const along = a * fx + c * fz,
        across = Math.abs(a * fz - c * fx);
      if (along < -APRON || along > length || across > (along <= 0 ? APRON : 1.35)) return;
      if (along <= 0) return top;
      return entry.y + along * grade;
    },
  };
}
/** The cutter leaves a round invert. Continuous steel sections bridge it at
 * the wheel contact elevation. Adjacent sections share their side vectors so
 * neither the deck nor its marker strips split open on steering changes. */
function ribbon(borer: BorerState, lamps: boolean) {
  const trail = borer.trail;
  const positions: number[] = [],
    indices: number[] = [],
    colors: number[] = [];
  const origin = trail[0];
  const ends = trail.map((p, i) => {
    const a = trail[Math.max(0, i - 1)],
      b = trail[Math.min(i + 1, trail.length - 1)];
    const dx = b.x - a.x,
      dz = b.z - a.z,
      len = Math.hypot(dx, dz) || 1;
    return (x: number, y: number): Point => [
      p.x - origin.x + (x * dz) / len,
      p.y - origin.y + y,
      p.z - origin.z - (x * dx) / len,
    ];
  });
  function face(a: Point, b: Point, c: Point, d: Point, rgb: Point) {
    const j = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    indices.push(j, j + 1, j + 2, j, j + 2, j + 3);
    for (let i = 0; i < 4; i++) colors.push(...rgb, 1);
  }
  const rail: Point = [0.29, 0.32, 0.32],
    dark: Point = [0.083, 0.1, 0.12];
  const landing = boreLanding(borer);
  if (landing && !lamps) {
    const local = orePointToEngine(orePointInFrame(origin));
    const { fx, fz } = landing;
    const corner = (across: number, along: number, height: number): Point => {
      const x = across * fz + along * fx,
        z = -across * fx + along * fz;
      const y =
        window.terrainManager?.sampleHeightAtEngine(local.x + x, local.z + z)?.y ?? origin.y;
      return [x, y - origin.y + height, z];
    };
    const strip = (lo: number, hi: number, y: number, color: Point) =>
      face(corner(lo, -APRON, y), corner(hi, -APRON, y), corner(hi, 0, y), corner(lo, 0, y), color);
    strip(-APRON, APRON, 0.012, dark);
    for (const side of [-1, 1]) {
      strip(side * 0.65 - 0.57, side * 0.65 + 0.57, 0.022, rail);
      strip(side * 1.45 - 0.045, side * 1.45 + 0.045, 0.022, [0.89, 0.52, 0.13]);
    }
  }
  for (let i = 1; i < trail.length; i++) {
    const p = (x: number, y: number, t: number): Point => {
      const a = ends[i - 1](x, y),
        b = ends[i](x, y);
      return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
    };
    const plate = (x: number, w: number, y: number, a: number, b: number, color: Point) => {
      face(p(x - w / 2, y, a), p(x + w / 2, y, a), p(x + w / 2, y, b), p(x - w / 2, y, b), color);
    };
    if (!lamps) {
      plate(0, 2.7, -0.015, 0, 1, dark);
      plate(0, 1.27, -0.005, 0.011, 0.989, [0.17, 0.2, 0.21]);
      for (let j = 1; j < 7; j++) plate(0, 0.7, 0.005, j / 7, j / 7 + 0.018, dark);
      if (i === 1)
        face(p(-1.35, -0.38, 0), p(1.35, -0.38, 0), p(1.35, -0.015, 0), p(-1.35, -0.015, 0), dark);
    }
    for (const s of [-1, 1]) {
      if (lamps) {
        plate(s * 1.29, 0.057, 0.063, 0.14, 0.48, i % 4 ? [0.19, 0.83, 0.85] : [1, 0.48, 0.11]);
        continue;
      }
      const edge = 1.35 * s;
      face(p(edge, -0.015, 0), p(edge, 0.055, 0), p(edge, 0.055, 1), p(edge, -0.015, 1), dark);
      plate(s * 1.29, 0.12, 0.055, 0, 1, rail);
      face(
        p(s * 1.23, 0.055, 0),
        p(s * 1.23, -0.015, 0),
        p(s * 1.23, -0.015, 1),
        p(s * 1.23, 0.055, 1),
        dark
      );
      plate(s * 0.943, 0.54, 0, 0.008, 0.992, rail);
      plate(s * 0.56, 0.062, 0.003, 0.03, 0.97, [0.89, 0.52, 0.13]);
      for (let j = 0; j < 5; j++)
        plate(s * 0.945, 0.456, 0.007, j / 5 + 0.06, j / 5 + 0.078, [0.135, 0.15, 0.15]);
    }
  }
  const data = new VertexData();
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.positions = positions;
  data.normals = normals;
  data.indices = indices;
  data.colors = colors;
  return data;
}

/** Two draws per active machine, independent of tunnel length. */
export function buildBorerDeck(scene: Scene, id: string) {
  const deck = new Mesh('bore-floor-' + id, scene),
    lamps = new Mesh('bore-markers-' + id, scene);
  lamps.parent = deck;
  const steel = new StandardMaterial('bore-steel-' + id, scene);
  steel.backFaceCulling = false;
  steel.emissiveColor = new Color3(0.24, 0.26, 0.3);
  steel.specularColor = new Color3(0.25, 0.27, 0.32);
  steel.specularPower = 34;
  const light = new StandardMaterial('bore-strip-' + id, scene);
  light.disableLighting = true;
  light.emissiveColor = Color3.White();
  light.backFaceCulling = false;
  deck.material = steel;
  deck.metadata = { borerFloor: id };
  deck.checkCollisions = true;
  lamps.material = light;
  lamps.isPickable = false;
  let previous = '';
  return {
    update(b: BorerState) {
      const trail = b.trail;
      deck.setEnabled(trail.length > 1);
      deck.position.copyFrom(orePointToEngine(orePointInFrame(trail[0])));
      if (trail.length < 2) return;
      const end = trail[trail.length - 1];
      const key = [b.strokes, trail.length, end.x, end.y, end.z].join(':');
      if (key === previous) return;
      previous = key;
      ribbon(b, false).applyToMesh(deck);
      ribbon(b, true).applyToMesh(lamps);
    },
    dispose() {
      deck.dispose(false, true);
    },
  };
}
