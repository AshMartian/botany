import { Color3, Constants, Mesh, PBRMaterial, Scene, Vector3, VertexData } from '@babylonjs/core';
import { toRaw } from 'vue';
import {
  roadJunctions,
  type RoadJunction as Junction,
  LANE_OFFSET,
  ROAD_HALF,
  roadLength,
  roadPose,
  type RoadEdge,
  type RoadNetwork,
  type RoadNode,
} from '@/models/building/RoadNetwork';
import { APRON_LENGTH, terminalRunoff } from '@/models/building/RoadApron';
import { sunDirection } from '@/models/scene/SunShadows';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { roadExclusions, type RockClearance } from '@/models/terrain/Scree';
import { TransitParts } from './TransitParts';

const ASPHALT = '#535860',
  SHOULDER = '#454955',
  PAINT = '#eeede1',
  OCHRE = '#ffc066',
  STEEL = '#4b5968',
  CONCRETE = '#aeb2ae',
  EDGE = ROAD_HALF - 0.39,
  SLAB = 0.34,
  INK = 0.014;
const TAU = Math.PI * 2;
type Section = (across: number, height: number) => Vector3;
type Segment = { cut: Section; d: number };
const cutAt = (center: Vector3, yaw: number): Section => {
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  return (x, h) => new Vector3(center.x + x * cos, center.y + h, center.z - x * sin);
};
const radial = (n: RoadNode, theta: number, radius: number, y = 0) =>
  new Vector3(n.x + radius * Math.sin(theta), n.y + y, n.z + radius * Math.cos(theta));
const terrain = (x: number, z: number) => globalThis.terrainManager?.sampleHeightAtEngine(x, z)?.y;

// The top faces meet at the exact survey samples. Adjacent strips and
// junctions share an edge instead of stacking partially coincident slabs.
class Pavement {
  private vertices: number[] = [];
  private faces: number[] = [];
  private lane: number[] = [];
  private colors: number[] = [];
  private uvs: number[] = [];
  private palette = new Map<string, Color3>();
  readonly clearances: RockClearance[] = [];

  constructor(
    readonly preview: boolean,
    readonly tint = '#35cbea'
  ) {}

  panel(
    tint: string,
    a: Vector3,
    b: Vector3,
    c: Vector3,
    d: Vector3,
    surface = 0,
    left = 0,
    right = 0,
    start = 0,
    end = 0,
    endLeft = left,
    endRight = right
  ) {
    const base = this.vertices.length / 3;
    let color = this.palette.get(tint);
    if (!color) {
      color = Color3.FromHexString(
        this.preview ? (surface === 2 ? '#eafaff' : this.tint) : tint
      ).toLinearSpace();
      this.palette.set(tint, color);
    }
    const wall = surface === 0 && ((a.x === b.x && a.z === b.z) || (a.x === d.x && a.z === d.z));
    const faceX = Math.abs(c.x - a.x) > Math.abs(c.z - a.z);
    for (const p of [a, b, c, d]) {
      this.vertices.push(p.x, p.y, p.z);
      this.colors.push(color.r, color.g, color.b, 1);
      if (wall) this.uvs.push(faceX ? p.x : p.z, p.y);
      else this.uvs.push(p.x, p.z);
    }
    this.faces.push(base, base + 1, base + 2, base, base + 2, base + 3);
    // Signed distances to the lane centre, continuous across the worn
    // tyre paths. The two halves of the roadway have separate coordinates.
    this.lane.push(
      left,
      start,
      surface,
      right,
      start,
      surface,
      endRight,
      end,
      surface,
      endLeft,
      end,
      surface
    );
  }

  carriageway(rows: Segment[], arrows: number[] = []) {
    for (let i = 1; i < rows.length; i++) {
      const { cut: a, d: s } = rows[i - 1],
        { cut: b, d: t } = rows[i];
      const arrow = arrows.find((d) => Math.abs((s + t) / 2 - d) < 1.42);
      for (const sign of [-1, 1]) {
        // Subdivide the surface itself. A separate decal plane will pierce
        // the asphalt on a curved incline, especially at a shallow angle.
        const lane = sign * LANE_OFFSET;
        const strip = (l: number, r: number, color: string, l2 = l, r2 = r) => {
          const x = sign < 0 ? -r : l,
            y = sign < 0 ? -l : r;
          const u = sign < 0 ? -r2 : l2,
            v = sign < 0 ? -l2 : r2;
          if (color === ASPHALT)
            this.panel(
              color,
              a(x, 0),
              a(y, 0),
              b(v, 0),
              b(u, 0),
              1,
              x - lane,
              y - lane,
              s / 4,
              t / 4,
              u - lane,
              v - lane
            );
          else this.panel(color, a(x, 0), a(y, 0), b(v, 0), b(u, 0), 2, 0, 0, 0.5, 0.5);
        };
        const centre = 0.112,
          half = 0.0455,
          inner = centre + half,
          outer = EDGE - 0.065;
        strip(0, centre - half, ASPHALT);
        strip(centre - half, inner, OCHRE);
        if (arrow === undefined) strip(inner, outer, ASPHALT);
        else {
          const head = ((s + t) / 2 - arrow) * sign >= 0.2;
          const width = (d: number) =>
            head ? 0.62 - (0.606 * ((d - arrow) * sign - 0.2)) / 1.22 : 0.142;
          const p = width(s),
            q = width(t);
          strip(inner, LANE_OFFSET - p, ASPHALT, inner, LANE_OFFSET - q);
          strip(LANE_OFFSET - p, LANE_OFFSET + p, PAINT, LANE_OFFSET - q, LANE_OFFSET + q);
          strip(LANE_OFFSET + p, outer, ASPHALT, LANE_OFFSET + q, outer);
        }
        strip(outer, EDGE + 0.065, PAINT);
        strip(EDGE + 0.065, ROAD_HALF, ASPHALT);
        if (!this.preview) {
          const x = sign * ROAD_HALF;
          const [p, q] = sign < 0 ? [b, a] : [a, b];
          this.panel(STEEL, p(x, 0), p(x, -SLAB), q(x, -SLAB), q(x, 0));
        }
      }
      if (!this.preview)
        this.panel(
          SHOULDER,
          a(-ROAD_HALF, -SLAB),
          b(-ROAD_HALF, -SLAB),
          b(ROAD_HALF, -SLAB),
          a(ROAD_HALF, -SLAB)
        );
    }
  }

  line(a: Section, b: Section, x: number, width: number, tint: string) {
    const l = x - width / 2,
      r = x + width / 2;
    this.panel(tint, a(l, INK), a(r, INK), b(r, INK), b(l, INK), 2, 0, 0, 0.5, 0.5);
  }

  // Dead ends meet the soil over the same taper used for vehicle access.
  // Sample each wheel lane, so a cambered verge needn't lift both wheels.
  terminal(node: RoadNode, yaw: number) {
    const heading = { dx: Math.sin(yaw), dz: Math.cos(yaw) };
    const cut = cutAt(new Vector3(node.x, node.y, node.z), yaw);
    const usable = [-LANE_OFFSET, LANE_OFFSET].some((side) =>
      terminalRunoff(node, heading, side, terrain)
    );
    if (!usable) {
      if (!this.preview)
        this.panel(
          STEEL,
          cut(-ROAD_HALF, 0),
          cut(ROAD_HALF, 0),
          cut(ROAD_HALF, -SLAB),
          cut(-ROAD_HALF, -SLAB)
        );
      return;
    }
    const lip = radial(node, yaw, APRON_LENGTH);
    const front = cutAt(lip, yaw);
    const section = (index: number) => {
      const verge = Math.abs(index) === 6;
      const x = verge ? Math.sign(index) * ROAD_HALF : (index * LANE_OFFSET) / 3;
      const edge = verge ? Math.sign(index) * (ROAD_HALF - 0.4) : x;
      const point = terminalRunoff(node, heading, edge, terrain, false);
      const rise = point ? point.y - node.y : 0;
      return {
        x,
        edge,
        start: cut(x, 0),
        bottom: cut(x, -SLAB),
        end: front(edge, rise),
        base: front(edge, rise - SLAB),
      };
    };
    let p = section(-6);
    if (!this.preview) {
      this.clearances.push({ x: lip.x, z: lip.z, radius: ROAD_HALF - 0.35, bottom: node.y - 1 });
      this.panel(STEEL, p.end, p.base, p.bottom, p.start);
    }
    for (let i = -5; i <= 6; i++) {
      const q = section(i),
        lane = i > 0 ? LANE_OFFSET : -LANE_OFFSET;
      this.panel(
        ASPHALT,
        p.start,
        q.start,
        q.end,
        p.end,
        1,
        p.x - lane,
        q.x - lane,
        0,
        APRON_LENGTH / 4,
        p.edge - lane,
        q.edge - lane
      );
      if (!this.preview) {
        this.panel(SHOULDER, p.bottom, p.base, q.base, q.bottom);
        this.panel(STEEL, p.end, q.end, q.base, p.base);
      }
      p = q;
    }
    if (!this.preview) this.panel(STEEL, p.start, p.bottom, p.base, p.end);
  }

  // Follow the same slices as the deck. A straight box between posts would
  // cut into the outside lane or leave gaps at a crest or tight corner.
  girder(cuts: Section[], tint: string, x: number, y: number, width: number, height: number) {
    const l = x - width / 2,
      r = x + width / 2,
      h = y + height / 2,
      g = y - height / 2;
    const start = cuts[0],
      end = cuts[cuts.length - 1];
    this.panel(tint, start(r, h), start(l, h), start(l, g), start(r, g));
    this.panel(tint, end(l, h), end(r, h), end(r, g), end(l, g));
    for (let i = 1; i < cuts.length; i++) {
      const p = cuts[i - 1],
        q = cuts[i];
      this.panel(tint, p(l, h), p(r, h), q(r, h), q(l, h));
      this.panel(tint, p(l, g), q(l, g), q(r, g), p(r, g));
      this.panel(tint, p(r, h), p(r, g), q(r, g), q(r, h));
      this.panel(tint, q(l, h), q(l, g), p(l, g), p(l, h));
    }
  }

  finish(frame: TransitParts) {
    const shape = new VertexData();
    const normals: number[] = [];
    VertexData.ComputeNormals(this.vertices, this.faces, normals);
    shape.positions = this.vertices;
    shape.indices = this.faces;
    shape.normals = normals;
    shape.uvs = this.uvs;
    shape.colors = this.colors;
    frame.pavement(shape, new Float32Array(this.lane));
  }
}

// A swept corner keeps both margins tangent, even at a 90-degree dogleg.
// The inner kerb has a much smaller radius than the outer kerb.
function bend(surface: Pavement, { site, radius, angles: [from, to] }: Junction) {
  const first = cutAt(radial(site, from, radius), from + Math.PI);
  const last = cutAt(radial(site, to, radius), to);
  const turn = 1 / Math.tan((to - from) / 2);
  const handle = (2 * Math.sin((to - from) / 2)) / (3 * Math.cos((Math.PI - to + from) / 4) ** 2);
  const rows: Segment[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12,
      u = 1 - t;
    const cut: Section = (x, h) => {
      const a = first(x, h),
        b = last(x, h);
      const k = handle * (radius + x * turn);
      const p = 1 - t * t * (3 - 2 * t),
        q = 1 - p;
      return new Vector3(
        p * a.x + q * b.x - 3 * t * u * k * (u * Math.sin(from) + t * Math.sin(to)),
        site.y + h,
        p * a.z + q * b.z - 3 * t * u * k * (u * Math.cos(from) + t * Math.cos(to))
      );
    };
    rows.push({ cut, d: 2 * radius * t });
  }
  surface.carriageway(rows);
}

function roundabout(
  surface: Pavement,
  frame: TransitParts,
  lights: TransitParts,
  { site, angles, radius: outer, lane, island }: Junction
) {
  const opening = Math.asin(ROAD_HALF / outer);
  const shoulder = Math.atan(ROAD_HALF / outer);
  const ring = (theta: number, radius: number, h = 0) => radial(site, theta, radius, h);
  // Mitre each edge stripe at its exact intersection with the circular
  // marking. Its inner and outer edges meet at different angles.
  const margin = outer - (ROAD_HALF - EDGE);
  const corner = (angle: number, side: number, delta: number) => {
    const r = margin + delta;
    return ring(angle + side * Math.asin((EDGE + delta) / r), r, INK);
  };
  // Triangulate each entrance from the circular kerb to the rectangular
  // end of the incoming deck without overlapping the tangent slab.
  function section(start: number, end: number, arm?: number) {
    const steps =
      arm === undefined ? Math.ceil((end - start) / 0.076) : 2 * Math.ceil((end - start) / 0.12);
    const radius = (angle: number) => {
      if (arm === undefined) return outer;
      const angleToArm = Math.abs(angle - arm);
      return angleToArm <= shoulder
        ? outer / Math.cos(angleToArm)
        : ROAD_HALF / Math.sin(angleToArm);
    };
    for (let i = 0; i < steps; i++) {
      const t = start + ((end - start) * i) / steps,
        u = start + ((end - start) * (i + 1)) / steps;
      const a = radius(t),
        b = radius(u);
      // Blend the worn wheel paths into the circle across the mouth.
      // Using only the radius creates a square patch of dust at each join.
      const left = island - 0.2,
        mouth = lane + 1;
      const track = (angle: number, r: number) =>
        arm === undefined ? r - lane : Math.abs(Math.abs(Math.sin(angle - arm)) * r - LANE_OFFSET);
      surface.panel(
        ASPHALT,
        ring(t, a),
        ring(t, mouth),
        ring(u, mouth),
        ring(u, b),
        1,
        track(t, a),
        mouth - lane,
        (t * lane) / 4,
        (u * lane) / 4,
        track(u, b)
      );
      surface.panel(
        ASPHALT,
        ring(t, mouth),
        ring(t, left),
        ring(u, left),
        ring(u, mouth),
        1,
        mouth - lane,
        left - lane,
        (t * lane) / 4,
        (u * lane) / 4
      );
      if (!surface.preview) {
        surface.panel(
          SHOULDER,
          ring(u, b, -SLAB),
          ring(u, left, -SLAB),
          ring(t, left, -SLAB),
          ring(t, a, -SLAB)
        );
        if (arm === undefined || Math.abs((t + u) / 2 - arm) > shoulder) {
          surface.panel(STEEL, ring(t, a), ring(u, b), ring(u, b, -SLAB), ring(t, a, -SLAB));
        }
      }
      const stripe = (r: number, width: number, color: string) =>
        surface.panel(
          color,
          ring(t, r + width / 2, INK),
          ring(t, r - width / 2, INK),
          ring(u, r - width / 2, INK),
          ring(u, r + width / 2, INK),
          2,
          0,
          0,
          0.5,
          0.5
        );
      stripe(island + 0.74, 0.135, OCHRE);
      if (arm === undefined) {
        const p = (offset: number) =>
          i === 0 ? corner(start - opening, 1, offset) : ring(t, margin + offset, INK);
        const q = (offset: number) =>
          i === steps - 1 ? corner(end + opening, -1, offset) : ring(u, margin + offset, INK);
        surface.panel(PAINT, p(0.065), p(-0.065), q(-0.065), q(0.065), 2, 0, 0, 0.5, 0.5);
      }
    }
  }

  angles.forEach((theta, i) => {
    const next = i + 1 === angles.length ? angles[0] + TAU : angles[i + 1];
    section(theta - opening, theta - shoulder, theta);
    section(theta - shoulder, theta + shoulder, theta);
    section(theta + shoulder, theta + opening, theta);
    section(theta + opening, next - opening);
    // The give-way triangles face the driver approaching on the
    // right. The outbound lane stays clear.
    const entry = (d: number) => cutAt(ring(theta, d), theta);
    for (const sign of [-1, 1])
      surface.line(
        (x) => corner(theta, sign, x * sign - EDGE),
        entry(outer),
        sign * EDGE,
        0.13,
        PAINT
      );
    const row = entry(outer - 1.28),
      tail = entry(outer - 0.72);
    for (let j = -2; j <= 2; j++) {
      const x = -LANE_OFFSET + j * 0.69;
      surface.panel(
        PAINT,
        row(x - 0.26, INK),
        row(x + 0.26, INK),
        tail(x + 0.025, INK),
        tail(x - 0.025, INK),
        2
      );
    }
    if (surface.preview) return;
    const centre = ring(theta, island - 0.64);
    const side = cutAt(centre, theta);
    frame.beam(STEEL, side(0, 0.1), side(0, 1.32), 0.105, 0.12, theta);
    frame.beam('#242d35', side(-0.88, 1.21), side(0.88, 1.21), 0.105, 0.76, theta + Math.PI / 2);
    const face = cutAt(ring(theta, island - 0.579), theta);
    for (const x of [-0.5, 0.03, 0.56])
      for (const h of [-1, 1])
        frame.beam(
          OCHRE,
          face(x + 0.14, 1.21 + h * 0.29),
          face(x - 0.14, 1.21),
          0.027,
          0.116,
          theta + Math.PI / 2
        );
  });

  if (surface.preview) return;
  const { x, y, z } = site;
  frame.drum(CONCRETE, x, y - 0.046, z, 2 * island + 0.28, 2 * island, 0.61, undefined, 48);
  frame.drum(STEEL, x, y + 0.25, z, 2 * island - 0.77, 2 * island - 0.86, 0.116, undefined, 48);
  // Break large island covers into service panels around the beacon.
  if (island > 4) {
    const cover = island - 1.42;
    frame.drum(
      '#303940',
      x,
      y + 0.302,
      z,
      2 * cover + 0.32,
      2 * cover + 0.24,
      0.054,
      undefined,
      48
    );
    frame.drum('#849198', x, y + 0.322, z, 2 * cover + 0.06, 2 * cover, 0.056, undefined, 48);
    const panels = Math.ceil((TAU * cover) / 2.8);
    for (let i = 0; i < panels; i++) {
      const theta = (i * TAU) / panels;
      frame.beam('#2d3740', ring(theta, 1.51, 0.35), ring(theta, cover, 0.35), 0.044, 0.025, theta);
      const tab = cutAt(
        ring(theta + Math.PI / panels, cover - 0.32, 0.35),
        theta + Math.PI / panels
      );
      frame.beam(
        STEEL,
        tab(-0.18, 0),
        tab(0.18, 0),
        0.115,
        0.045,
        theta + Math.PI / panels + Math.PI / 2
      );
    }
  }
  frame.drum('#343e47', x, y + 0.33, z, 3.24, 3.1, 0.1, undefined, 24);
  frame.drum(CONCRETE, x, y + 0.72, z, 1.61, 0.88, 0.73);
  frame.drum(STEEL, x, y + 1.47, z, 0.58, 0.45, 0.92);
  frame.drum('#dc8535', x, y + 1.92, z, 0.75, 0.86, 0.116);
  lights.drum('#ffc479', x, y + 2.073, z, 0.64, 0.64, 0.19);
  frame.drum(STEEL, x, y + 2.2, z, 0.85, 0.66, 0.08);
}

// Retain grade breaks, tight bends and paint transitions. Long gentle
// curves rarely need a full set of rail and deck faces every 60 cm.
function deckRows(samples: Segment[], fixed: Set<number>) {
  const edge = samples.map(({ cut }) => [cut(-ROAD_HALF, 0), cut(ROAD_HALF, 0)]);
  const rows = [samples[0]];
  function span(a: number, b: number) {
    let split = -1,
      error = 0.008 ** 2;
    for (let i = a + 1; i < b; i++) {
      const t = (samples[i].d - samples[a].d) / (samples[b].d - samples[a].d);
      for (const side of [0, 1]) {
        const p = edge[a][side],
          q = edge[b][side],
          r = edge[i][side];
        const dx = r.x - p.x - t * (q.x - p.x),
          dz = r.z - p.z - t * (q.z - p.z);
        const e = dx * dx + dz * dz;
        if (e > error) {
          error = e;
          split = i;
        }
      }
    }
    if (split < 0) rows.push(samples[b]);
    else {
      span(a, split);
      span(split, b);
    }
  }
  let start = 0;
  for (let i = 1; i < samples.length; i++) {
    if (!fixed.has(samples[i].d) && i < samples.length - 1) continue;
    span(start, i);
    start = i;
  }
  return rows;
}

function roadway(
  surface: Pavement,
  frame: TransitParts,
  lamps: TransitParts,
  edge: RoadEdge,
  source: Junction,
  dest: Junction
) {
  const a = source.site,
    b = dest.site;
  const length = roadLength(a, b, edge);
  const start = source.radius,
    end = length - dest.radius;
  if (end <= start) return;
  const heading = (d: number) => {
    const { dx, dz } = roadPose(a, b, edge, d / length);
    return Math.atan2(dx, dz);
  };
  const inlet = heading(0),
    outlet = heading(length);
  const at = (d: number): Section => {
    // Force the seam onto the same tangent as the junction. Interpolated
    // tangents at the first curved sample can differ by a few millimetres.
    if (d === start && start) return cutAt(radial(a, inlet, start), inlet);
    if (d === end && end < length) return cutAt(radial(b, outlet, end - length), outlet);
    const { x, y, z, dx, dz } = roadPose(a, b, edge, d / length);
    return (side, rise) => new Vector3(x + side * dz, y + rise, z - side * dx);
  };
  const sampleStep = length / (edge.heights.length - 1);
  const stations = [start];
  const fixed = new Set<number>();
  for (let i = 1; i < edge.heights.length - 1; i++) {
    const d = i * sampleStep;
    if (d <= start + 1e-5 || d >= end - 1e-5) continue;
    if (Math.abs(2 * edge.heights[i] - edge.heights[i - 1] - edge.heights[i + 1]) > 1e-6)
      fixed.add(d);
    if (edge.path || fixed.has(d)) stations.push(d);
  }
  stations.push(end);
  const arrows: number[] = [];
  if (end - start >= 4.5) {
    const count = Math.max(1, Math.round((end - start) / 24));
    for (let i = 0; i < count; i++) {
      const d = start + ((end - start) * (i + 0.5)) / count;
      arrows.push(d);
      // The opposing arrows have mirrored head and stem transitions.
      for (const k of [d - 1.42, d - 0.2, d + 0.2, d + 1.42]) {
        fixed.add(k);
        stations.push(k);
      }
    }
    stations.sort((a, b) => a - b);
  }
  const slices = stations
    .filter((d, i) => {
      if (!i || d - stations[i - 1] > 1e-5) return true;
      if (fixed.has(d)) fixed.add(stations[i - 1]);
      return false;
    })
    .map((d) => ({ d, cut: at(d) }));
  const rows = edge.path ? deckRows(slices, fixed) : slices;
  surface.carriageway(rows, arrows);
  if (!start) surface.terminal(a, inlet + Math.PI);
  if (end === length) surface.terminal(b, outlet);

  if (surface.preview) {
    // Include the bearing positions when orbiting underneath a draft.
    for (const { d, side, ground } of edge.piers) {
      const cut = at(d),
        yaw = heading(d),
        p = cut(side, 0);
      frame.beam(surface.tint, new Vector3(p.x, ground, p.z), cut(side, -0.12), 0.82, 0.95, yaw);
      frame.beam(surface.tint, cut(-3.78, -0.11), cut(3.78, -0.11), 0.63, 0.22, yaw + Math.PI / 2);
    }
    return;
  }

  // Adjacent exclusion circles overlap at the edge of the pavement, with
  // grade allowance for rocks midway between samples. Keep the area below
  // an overpass untouched except at its actual footings.
  const outside = edge.path ? 1.6 : 1;
  const samples = Math.ceil(((end - start) * outside) / 2.5);
  const spacing = (end - start) / samples;
  for (let i = 0; i < samples; i++) {
    const { x, y, z } = at(start + (i + 0.5) * spacing)(0, 0);
    surface.clearances.push({
      x,
      z,
      radius: Math.hypot(ROAD_HALF, (spacing * outside) / 2),
      bottom: y - 0.8 - 0.11 * spacing,
    });
  }
  // Keep level shoulders open to docking traffic. Rail only the bays
  // where the deck actually rises off the ground.
  const bays = Math.ceil((end - start) / 3.7);
  const spans = Array.from({ length: bays + 1 }, (_, i) => start + ((end - start) * i) / bays);
  const drop = (d: number, side: number) => {
    const p = at(d)(side, 0);
    const ground = terrain(p.x, p.z);
    if (ground !== undefined) return p.y - ground;
    return edge.piers.length ? p.y - a.y : 0;
  };
  for (const sign of [-1, 1]) {
    const x = sign * (ROAD_HALF - 0.12);
    let railing: number | undefined;
    spans.forEach((s, i) => {
      const t = spans[i + 1];
      const raised = i < bays && Math.max(drop(s, x), drop((s + t) / 2, x), drop(t, x)) > 0.75;
      const p = at(s);
      if (raised || railing !== undefined) {
        const yaw = heading(s);
        frame.beam(STEEL, p(x, -0.18), p(x, 0.79), 0.145, 0.135, yaw);
        frame.beam(CONCRETE, p(x, -0.14), p(x, 0.11), 0.212, 0.27, yaw);
        lamps.beam('#ffb960', p(x, 0.54), p(x, 0.61), 0.169, 0.162, yaw);
      }
      if (raised) railing ??= s;
      else if (railing !== undefined) {
        const from = railing;
        const cuts = [
          at(from),
          ...rows.filter(({ d }) => d > from + 1e-5 && d < s - 1e-5).map(({ cut }) => cut),
          p,
        ];
        surface.girder(cuts, CONCRETE, x, 0.744, 0.165, 0.128);
        surface.girder(cuts, STEEL, x, 0.395, 0.08, 0.083);
        surface.girder(cuts, STEEL, sign * 3.26, -0.442, 0.26, 0.31);
        surface.girder(cuts, CONCRETE, sign * 3.26, -0.56, 0.39, 0.064);
        railing = undefined;
      }
    });
  }
  for (const { d, side, ground, compact } of edge.piers) {
    const cut = at(d),
      yaw = heading(d),
      top = cut(side, 0);
    surface.clearances.push({ x: top.x, z: top.z, radius: 1.1 });
    const rise = top.y - ground;
    if (rise <= 0.55) continue;
    frame.beam(STEEL, cut(-3.78, -0.58), cut(3.78, -0.58), 0.63, 0.38, yaw + Math.PI / 2);
    frame.beam(STEEL, new Vector3(top.x, ground - 0.26, top.z), cut(side, -0.55), 0.82, 0.95, yaw);
    if (rise < 1.37) continue;
    frame.drum(CONCRETE, top.x, ground + 0.12, top.z, 1.56, 1.34, 0.57);
    frame.drum('#e88e41', top.x, ground + 0.442, top.z, 1.33, 1.33, 0.098);
    if (compact || rise < 2.35) continue;
    const collar = cut(side, -1.72);
    frame.drum('#324255', collar.x, collar.y, collar.z, 1.2, 1.2, 0.32);
    for (const sign of [-1, 1]) {
      const rim = sign * 3.41;
      if (Math.abs(rim - side) > 0.84)
        frame.beam(CONCRETE, collar, cut(rim, -0.63), 0.37, 0.3, yaw + Math.PI / 2);
    }
  }
}

/** Runtime and construction share exact surveyed geometry. The preview
 * never enters the pick list or the player collision registry. */
export function renderRoads(
  scene: Scene,
  network: RoadNetwork,
  preview = false,
  draft?: readonly RoadEdge[] | string,
  editing = false
): Mesh | undefined {
  if (!network.edges.length) return;
  // Retain all arm directions to match the actual kerbs, but highlight
  // only newly paved sections, or just the selected stretch on removal.
  const removing = preview && typeof draft === 'string';
  const changed =
    preview && draft
      ? new Set(typeof draft === 'string' ? [draft] : draft.map((e) => e.id))
      : undefined;
  const active = new Set<Junction>();
  const junctions = roadJunctions(network);
  const links = network.edges.flatMap((edge) => {
    const a = junctions.get(edge.from),
      b = junctions.get(edge.to);
    if (!a || !b) return [];
    if (changed && !changed.has(edge.id)) return [];
    if (!removing) {
      active.add(a);
      active.add(b);
    }
    return [{ edge, a, b }];
  });
  const pavement = new Pavement(preview, removing ? '#ff513c' : undefined),
    frame = new TransitParts(),
    lights = new TransitParts();
  for (const node of active) {
    if (!preview && node.angles.length >= 2) {
      const { x, y, z } = node.site;
      pavement.clearances.push({
        x,
        z,
        radius: node.radius,
        bottom: y - 0.8,
      });
    }
    if (node.angles.length === 2) bend(pavement, node);
    if (node.angles.length >= 3) roundabout(pavement, frame, lights, node);
  }
  for (const { edge, a, b } of links) roadway(pavement, frame, lights, edge, a, b);
  if (!links.length) return;
  pavement.finish(frame);
  const mesh = frame.mesh(
    scene,
    preview ? 'Road preview' : 'Freight roads',
    preview ? 'light' : 'route'
  );
  mesh.metadata = {
    freightRoads: true,
    preview,
    roads: links.length,
    roundabouts: [...active].filter((n) => n.angles.length >= 3).length,
    piers: links.reduce((n, l) => n + l.edge.piers.length, 0),
  };
  const material = mesh.material;
  mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
  if (preview) {
    mesh.position.y = 0.068;
    if (material instanceof PBRMaterial) {
      material.alpha = 0.58;
      // The committed surface is still supporting live traffic while a
      // player lowers the draft. Keep the cyan overlay visible below it.
      if (editing) material.depthFunction = Constants.ALWAYS;
      if (removing) material.emissiveColor.set(0.125, 0.017, 0.01);
      else material.emissiveColor.set(0, 0.046, 0.095);
    }
    return mesh;
  }

  if (lights.shapes.length) {
    const glow = lights.mesh(scene, 'Freight reflectors', 'light');
    const lightMaterial = glow.material;
    if (lightMaterial instanceof PBRMaterial) lightMaterial.emissiveColor.set(0.29, 0.071, 0.006);
    glow.onDisposeObservable.addOnce(() => lightMaterial?.dispose(false, false));
    glow.parent = mesh;
  }
  mesh.receiveShadows = mesh.isPickable = mesh.checkCollisions = true;
  // A long sunlit surface can self-shadow in bands at grazing angles.
  // Share its GPU buffers with a depth-only caster displaced along the
  // light ray. The road silhouette stays aligned in the shadow map.
  if (globalThis.shadowGenerator && mesh.geometry) {
    const caster = new Mesh('Freight road shadow', scene);
    mesh.geometry.applyToMesh(caster);
    caster.parent = mesh;
    caster.material = mesh.material;
    caster.layerMask = 0;
    caster.isPickable = false;
    const trackSun = () => {
      const sun = scene.metadata?.toSun;
      if (sun) sun.scaleToRef(-0.27, caster.position);
      else sunDirection.scaleToRef(0.27, caster.position);
    };
    trackSun();
    const observer = scene.onBeforeRenderObservable.add(trackSun);
    caster.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.remove(observer));
    caster.computeWorldMatrix(true);
    registerObjectShadow(caster);
  }
  const key = toRaw(scene),
    clearances = pavement.clearances;
  roadExclusions.set(key, clearances);
  mesh.onDisposeObservable.addOnce(() => {
    if (roadExclusions.get(key) === clearances) roadExclusions.delete(key);
  });
  const collisions = globalThis.collisions;
  if (collisions) {
    collisions.appendCollisionByMeshes([mesh], true);
    mesh.onDisposeObservable.addOnce(() => {
      collisions.listCollisions = collisions.listCollisions.filter((m) => toRaw(m) !== mesh);
    });
  }
  return mesh;
}
