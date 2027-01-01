import {
  Color3,
  FreeCamera,
  Matrix,
  MeshBuilder,
  StandardMaterial,
  Vector3,
  type Camera,
  type Observer,
  type Scene,
  type Mesh,
} from '@babylonjs/core';
import { distance } from '@/models/building/SitePlan';
import type { Point2 } from '@/models/machines/Spatial';
import { performanceService } from './PerformanceService';

// Interpolate the viewing distance and the point we're looking at together.
// Turning a drone back toward the pilot then follows an arc, even at +/-π.
interface Shot {
  focus: Vector3;
  back: number;
  up: number;
  yaw: number;
  fov: number;
  near: number;
  width: number;
}

function shoulder(camera: Camera): Shot {
  const { origin, direction } = camera.getForwardRay();
  const aim = direction.scale(4);
  return {
    focus: origin.add(aim),
    back: Math.hypot(aim.x, aim.z),
    up: -aim.y,
    yaw: Math.atan2(aim.x, aim.z),
    fov: camera.fov,
    near: camera.minZ,
    width: camera.viewport.width,
  };
}

function blend(a: Shot, b: Shot, t: number): Shot {
  const f = t * t * (3 - 2 * t);
  const mix = (x: number, y: number) => x + f * (y - x);
  return {
    focus: Vector3.Lerp(a.focus, b.focus, f),
    back: mix(a.back, b.back),
    up: mix(a.up, b.up),
    yaw: mix(a.yaw, b.yaw),
    fov: mix(a.fov, b.fov),
    near: mix(a.near, b.near),
    width: mix(a.width, b.width),
  };
}

const landing = new WeakMap<Scene, ConstructionView>();
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const ORBIT_RADIANS_PER_PIXEL = 0.007;

/** Keep drawing terrain beneath the inspector while centering the optical axis
 * on the usable ground strip. The same frustum drives culling and native picks.
 * Reapply the shift whenever Babylon rebuilds the lens (including render resizes). */
class DroneCamera extends FreeCamera {
  workingWidth = 1;

  override getProjectionMatrix(force?: boolean) {
    const projection = super.getProjectionMatrix(force);
    const m = projection.m;
    // clip.x += (workingWidth - 1) * clip.w. Preserve Babylon's depth terms.
    const shift = (this.workingWidth - 1) * m[11];
    if (Math.abs(m[8] - shift) > 1e-7) {
      projection.setRowFromFloats(2, shift, m[9], m[10], m[11]);
    }
    return projection;
  }
}

/** A temporary camera on the live scene. Player camera and controls stay intact. */
export class ConstructionView {
  private original: Camera | null;
  private camera: DroneCamera;
  private onRelease?: () => void;
  private start?: Shot;
  private displayed!: Shot;
  private width = 1;
  private lensWidth = 1;
  private flight?: {
    from: Shot;
    yaw: number;
    elapsed: number;
    duration: number;
    returning: boolean;
    takeoff: boolean;
    redraw?: () => void;
    observer: Observer<Scene>;
  };
  private target: Point2;
  private pitch = 0.92;
  private yaw = 0;
  private radius = 30;
  private manual = false;
  /** Only intentional translations lead the operator. Framing cancels the previous destination. */
  onPan?: (point?: Point2) => void;
  get userAdjusted() {
    return this.manual;
  }
  private preview?: Mesh;
  private boundary?: Mesh;
  private material: StandardMaterial;
  private groundY: number;
  constructor(
    private scene: Scene,
    private home: Point2 & { y: number }
  ) {
    // Reopening during descent continues exactly where the last frame ended.
    const previous = landing.get(scene);
    if (previous) {
      if (scene.activeCamera === previous.camera) this.start = previous.displayed;
      previous.onRelease = undefined;
      previous.finishFlight();
    }
    this.original = scene.activeCamera;
    const forward = this.original?.getForwardRay().direction;
    if (forward) this.yaw = Math.atan2(forward.x, forward.z);
    this.camera = new DroneCamera('construction-view', Vector3.Zero(), scene);
    this.camera.minZ = 0.15;
    this.camera.maxZ = this.original?.maxZ ?? 2000;
    this.material = new StandardMaterial('route-preview', scene);
    this.material.disableLighting = true;
    this.material.alpha = 0.9;
    this.target = { x: home.x, z: home.z };
    this.groundY = home.y;
    scene.activeCamera = this.camera;
    this.update();
  }
  get flying() {
    return !!this.flight;
  }
  /** Start only after the HUD has framed its destination and reserved its viewport. */
  flyIn(redraw: () => void) {
    if (this.original && !this.flight && !reducedMotion()) {
      this.fly(this.start ?? shoulder(this.original), 560, redraw, true);
    }
    this.start = undefined;
  }
  /** Fit a different size design from the currently displayed pose, including a fast second pick. */
  frameDesign(p: Point2, radius: number, redraw: () => void) {
    const from = this.displayed;
    this.stopFlight();
    this.frame(p, radius);
    if (!reducedMotion()) this.fly(from, 360, redraw);
    else redraw();
  }
  private fly(from: Shot, duration: number, redraw?: () => void, takeoff = false) {
    const observer = this.scene.onBeforeRenderObservable.add(() => {
      const flight = this.flight;
      if (!flight) return;
      // Cap long shader compilation frames so takeoff never skips straight to the end.
      flight.elapsed += Math.min(70, this.scene.getEngine().getDeltaTime());
      if (
        flight.elapsed >= flight.duration ||
        this.scene.activeCamera !== this.camera ||
        this.original?.isDisposed()
      ) {
        this.finishFlight();
        return;
      }
      this.update(true);
      redraw?.();
    });
    this.flight = {
      from,
      yaw: from.yaw,
      elapsed: 0,
      duration,
      returning: !redraw,
      takeoff,
      redraw,
      observer,
    };
    this.update();
    redraw?.();
  }
  private stopFlight() {
    this.flight?.observer.remove();
    this.flight = undefined;
    landing.delete(this.scene);
  }
  finishFlight() {
    const flight = this.flight;
    if (!flight) return;
    this.stopFlight();
    if (flight.returning) this.release();
    else {
      this.update();
      flight.redraw?.();
    }
  }
  private update(tick = false) {
    const started = performanceService.begin();
    try {
      this.updateCamera(tick);
    } finally {
      performanceService.end('build.camera', started);
    }
  }
  private updateCamera(tick: boolean) {
    const flight = this.flight;
    const dest = flight?.returning && this.original ? shoulder(this.original) : this.drone();
    if (flight) {
      // Reframing (for example, selecting Roads during takeoff) must not pop
      // the view to the new destination halfway through a move.
      if (!tick && flight.elapsed > 0) {
        flight.from = this.displayed;
        flight.yaw = this.displayed.yaw;
        flight.duration = Math.max(200, flight.duration - flight.elapsed);
        flight.elapsed = 0;
      }
      // A moving pilot can turn through the opposite heading while landing.
      // Unwrap against the previous destination to avoid reversing the orbit.
      const turn = dest.yaw - flight.yaw;
      flight.yaw += Math.atan2(Math.sin(turn), Math.cos(turn));
      dest.yaw = flight.yaw;
    }
    const shot = flight ? blend(flight.from, dest, flight.elapsed / flight.duration) : dest;
    const { focus, back, yaw } = shot;
    const x = focus.x - back * Math.sin(yaw);
    const z = focus.z - back * Math.cos(yaw);
    // Keep the boom out of high ground on a hillside, preserving the aim point.
    const soil = window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
    if (soil !== undefined && (!flight || flight.elapsed > 0)) {
      shot.up = Math.max(shot.up, soil + 0.18 - focus.y);
    }
    this.displayed = shot;
    this.camera.fov = shot.fov;
    this.camera.minZ = shot.near;
    this.camera.workingWidth = shot.width;
    this.camera.position.set(x, focus.y + shot.up, z);
    this.camera.rotation.set(Math.atan2(shot.up, back), yaw, 0);
    this.camera.getViewMatrix(true);
    this.camera.getProjectionMatrix(true);
  }
  private drone(): Shot {
    const { x, z } = this.target;
    this.groundY = window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? this.groundY;
    const focus = new Vector3(x, this.groundY + 1, z);
    // Fitting a long route on a narrow screen can otherwise put the camera above
    // 200 m of dust. Keep the visible ground span while bringing the lens closer.
    // Limit the wider angle as the player orbits toward the horizon.
    const halfSpan = this.radius * Math.tan(0.94 / 2);
    const halfFov = Math.max(0.94 / 2, Math.min(1.1, this.pitch - 0.2, Math.atan(halfSpan / 54)));
    const distance = halfSpan / Math.tan(halfFov);
    return {
      focus,
      back: distance * Math.cos(this.pitch),
      up: distance * Math.sin(this.pitch),
      yaw: this.yaw,
      fov: 2 * halfFov,
      near: 0.15,
      width: this.lensWidth,
    };
  }
  /** Recenter an inspector after a narrow layout change without moving the operator or changing zoom. */
  centerOn(p: Point2) {
    this.target = { x: p.x, z: p.z };
    this.update();
  }
  frame(p: Point2 = this.home, radius = 30, top = false) {
    this.onPan?.();
    this.manual = false;
    this.target = { x: p.x, z: p.z };
    // Fit the same working area on portrait screens without clipping the room handles.
    const portrait = window.innerHeight / (window.innerWidth * this.width);
    this.radius = Math.min(100, radius * Math.max(1, portrait * (top ? 0.8 : 1)));
    this.pitch = top ? 1.4 : 0.92;
    this.update();
  }
  /** Show the order and its live path in the area left between the toolbar and inspector. */
  frameHaul(points: Point2[], stacked: boolean, branch = false) {
    this.onPan?.();
    if (!points.length) return;
    const w = window.innerWidth * this.width,
      h = window.innerHeight;
    const portrait = stacked && h > w;
    if ((portrait || branch) && points.length >= 2) {
      // A long order fits across a phone when the stops share the same screen row.
      const [a, b] = points;
      this.yaw = Math.atan2(a.z - b.z, b.x - a.x);
    }
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw);
    const across = points.map((p) => p.x * c - p.z * s),
      along = points.map((p) => p.x * s + p.z * c);
    const span = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    const mid = (xs: number[]) => Math.min(...xs) + span(xs) / 2;
    // Landscape touch controls occupy the right of the ground strip.
    const inset = branch && !portrait ? Math.min(405, w * 0.48) : 0;
    const width = Math.max(100, w - inset - (stacked ? 110 : 172)),
      height = branch
        ? Math.max(60, h * 0.47 - (portrait ? 240 : 130))
        : Math.max(95, h * (stacked ? 0.25 : 0.84) - 90);
    this.pitch = 1.5;
    this.radius = Math.min(
      340,
      Math.max(23, (h * span(across)) / width, (h * span(along)) / height)
    );
    const z = mid(along) - this.radius * (inset ? 0.16 : 0.04);
    const x = mid(across) + (this.radius * inset) / (2 * h);
    this.target = { x: x * c + z * s, z: z * c - x * s };
    this.update();
  }
  // On narrow displays leave the fitting between the toolbar and the dock.
  frameJunction(point: Point2) {
    this.onPan?.();
    this.radius = window.innerHeight > window.innerWidth ? 11 : 14;
    this.pitch = 0.83;
    const offset = this.radius * (window.innerHeight > window.innerWidth ? 0.05 : 0.095);
    this.target = {
      x: point.x - offset * Math.sin(this.yaw),
      z: point.z - offset * Math.cos(this.yaw),
    };
    this.update();
  }
  frameFactory(point: Point2, yaw: number) {
    this.frameStructure(point,yaw,16);
  }
  frameStructure(point: Point2, yaw: number, size: number) {
    this.onPan?.();
    const h = window.innerHeight;
    const stacked = this.width > 0.99;
    this.pitch = 1.34;
    this.yaw = yaw;
    this.radius = size * Math.max(stacked ? 29/16 : 1, (1.125 * h) / this.viewportWidth);
    const offset = this.radius * (stacked ? 0.03 : 0);
    this.target = { x: point.x - offset * Math.sin(yaw), z: point.z - offset * Math.cos(yaw) };
    this.update();
  }
  frameRoads() {
    this.frame(this.home, 68, true);
    if (window.innerWidth <= 580 && window.innerHeight > window.innerWidth) {
      // Keep the focus between the touch toolbar and the bottom inspector.
      this.radius = Math.min(128, Math.max(85, (58 * window.innerHeight) / window.innerWidth));
      const shift = this.radius * 0.065;
      this.target = {
        x: this.home.x - shift * Math.sin(this.yaw),
        z: this.home.z - shift * Math.cos(this.yaw),
      };
      this.update();
    }
  }
  /** Reserve the desktop inspector's CSS width; keep world positions and native picking intact. */
  setViewport(width: number) {
    this.setWorkArea(width);
    this.lensWidth = this.width;
    this.update();
  }
  /** Clip overlays at the dock without displacing the player's ground anchor. */
  setWorkArea(width: number) {
    this.width = Math.min(1, Math.max(0.35, width));
  }
  get viewportWidth() {
    return (this.flying ? this.camera.workingWidth : this.width) * window.innerWidth;
  }
  get height() {
    return this.camera.position.y - this.groundY;
  }
  private anchor(x?: number, y?: number) {
    this.manual = true;
    this.finishFlight();
    if (x === undefined || y === undefined) return;
    return window.terrainManager?.raycastTerrainFast(this.ray(x, y), 180)?.point;
  }
  private shift(dx: number, dz: number) {
    const x = this.target.x + dx - this.home.x;
    const z = this.target.z + dz - this.home.z;
    const scale = 80 / Math.max(80, Math.hypot(x, z));
    this.target = { x: this.home.x + x * scale, z: this.home.z + z * scale };
    this.update();
  }
  // Match a picked world point to a screen coordinate. A second pass corrects
  // for the change in camera elevation as the focus crosses sloping terrain.
  private hold(point?: Vector3, x?: number, y?: number) {
    if (!point || x === undefined || y === undefined) return false;
    for (let i = 0; i < 2; i++) {
      const p = this.planeHit(x, y, point.y);
      if (!p) return i > 0;
      if (distance(point, p) < 0.0001) break;
      const old = this.groundY;
      this.shift(point.x - p.x, point.z - p.z);
      if (old === this.groundY) break;
    }
    return true;
  }
  orbit(dx: number, dy: number, x?: number, y?: number) {
    const anchor = this.anchor(x, y);
    this.yaw += dx * ORBIT_RADIANS_PER_PIXEL;
    this.pitch = Math.min(1.5, Math.max(0.36, this.pitch + dy * 0.006));
    this.update();
    this.hold(anchor, x, y);
  }
  zoom(factor: number, x?: number, y?: number) {
    const anchor = this.anchor(x, y);
    this.radius = Math.max(7, Math.min(Math.max(136, this.radius), this.radius * factor));
    this.update();
    this.hold(anchor, x, y);
  }
  /** CSS drag delta. With a pointer, anchor the ground under its previous position. */
  pan(dx: number, dy: number, x?: number, y?: number) {
    const anchor = this.anchor(x, y);
    if (!(x !== undefined && y !== undefined && this.hold(anchor, x + dx, y + dy))) {
      const s = (2 * this.radius * Math.tan(0.94 / 2)) / window.innerHeight,
        along = dy / Math.sin(this.pitch),
        c = Math.cos(this.yaw),
        t = Math.sin(this.yaw);
      this.shift(s * (-dx * c + along * t), s * (dx * t + along * c));
    }
    if (dx || dy) this.onPan?.(this.target);
  }
  project(point: Point2, height = 0, ground?: number) {
    const viewport = this.camera.viewport.toGlobal(window.innerWidth, window.innerHeight);
    const p = this.screenPoint(point, height, ground, viewport);
    if (!p) return;
    if (
      p.x < viewport.x ||
      p.x > viewport.x + this.viewportWidth ||
      p.y < 0 ||
      p.y > window.innerHeight
    )
      return;
    return { left: p.x + 'px', top: p.y + 'px' };
  }
  /** Keep offscreen vertices so a segment crossing the map still draws at either edge. */
  screenPoint(
    point: Point2,
    height = 0,
    ground?: number,
    viewport = this.camera.viewport.toGlobal(window.innerWidth, window.innerHeight)
  ) {
    const y = ground ?? window.terrainManager?.sampleHeightAtEngine(point.x, point.z)?.y;
    if (y === undefined) return;
    const projected = Vector3.Project(
      new Vector3(point.x, y + height, point.z),
      Matrix.Identity(),
      this.camera.getTransformationMatrix(),
      viewport
    );
    if (projected.z >= 0 && projected.z <= 1) return projected;
  }
  private ray(x: number, y: number) {
    return this.scene.createPickingRay(x, y, Matrix.Identity(), this.camera);
  }
  /** Pick the visible deck, even when an underpass is closer to the ground hit. */
  road(x: number, y: number) {
    const hit = this.scene.pickWithRay(
      this.ray(x, y),
      (m) => m.isEnabled() && m.isVisible && m.metadata?.freightRoads && !m.metadata.preview
    );
    const p = hit?.pickedPoint;
    return p && distance(p, this.home) <= 80 ? { x: p.x, z: p.z, y: p.y } : undefined;
  }
  /** Drag the handle at its own height. Projecting it down onto soil
   * can jump several metres when the player orbits an elevated road. */
  plane(x: number, y: number, height: number) {
    const p = this.planeHit(x, y, height);
    if (p && distance(p, this.home) <= 80) return { x: p.x, z: p.z };
  }
  private planeHit(x: number, y: number, height: number) {
    const r = this.ray(x, y);
    if (Math.abs(r.direction.y) < 1e-5) return;
    const t = (height - r.origin.y) / r.direction.y;
    if (t <= 0 || t > 180) return;
    return r.origin.add(r.direction.scale(t));
  }
  surface(x: number, y: number): Point2 | undefined {
    const hit = window.terrainManager?.raycastTerrainFast(
      this.ray(x, y),
      Math.max(180, this.radius + 80)
    );
    if (!hit || distance(hit.point, this.home) > 80) return;
    return { x: hit.point.x, z: hit.point.z };
  }
  pick(x: number, y: number) {
    // The caller coalesces pointer motion. Never traverse the scene on idle frames.
    const hit = this.scene.pickWithRay(
      this.ray(x, y),
      (m) =>
        m.isEnabled() &&
        m.isVisible &&
        !!(m.metadata?.buildingId || m.metadata?.siteLineId || m.metadata?.conveyorJunctionId)
    );
    const meta = hit?.pickedMesh?.metadata;
    return {
      site: (meta?.conveyorJunctionId ?? meta?.buildingId) as string | undefined,
      line: meta?.siteLineId as string | undefined,
      point: hit?.pickedPoint
        ? { x: hit.pickedPoint.x, y: hit.pickedPoint.y, z: hit.pickedPoint.z }
        : undefined,
    };
  }
  showReach(radius: number) {
    this.boundary?.dispose();
    this.boundary = undefined;
    if (!radius) return;
    const lines: Vector3[][] = [];
    for (let i = 0; i < 96; i++) {
      const segment: Vector3[] = [];
      for (const n of [i, i + 0.67]) {
        const angle = (n * Math.PI) / 48;
        const x = this.home.x + Math.cos(angle) * radius,
          z = this.home.z + Math.sin(angle) * radius;
        const sample = window.terrainManager?.sampleHeightAtEngine(x, z);
        if (sample) segment.push(new Vector3(x, sample.y + 0.12, z));
      }
      if (segment.length === 2) lines.push(segment);
    }
    if (!lines.length) return;
    const ring = MeshBuilder.CreateLineSystem('construction-reach', { lines }, this.scene);
    ring.isPickable = false;
    ring.color = Color3.FromHexString('#adfaff');
    this.boundary = ring;
  }
  /** Pass an already sampled conveyorPath with deck=true. Other previews
   * remain projected onto terrain even if given a site's 3D position. */
  draw(points: (Point2 & { y?: number })[], color: string, deck = false) {
    this.preview?.dispose();
    this.preview = undefined;
    if (points.length < 2) return;
    const path: Vector3[] = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i],
        count = Math.ceil(distance(a, b));
      for (let j = path.length ? 1 : 0; j <= count && count; j++) {
        const x = a.x + ((b.x - a.x) * j) / count,
          z = a.z + ((b.z - a.z) * j) / count;
        if (deck && a.y !== undefined && b.y !== undefined) {
          path.push(new Vector3(x, a.y + ((b.y - a.y) * j) / count, z));
        } else {
          const sample = window.terrainManager?.sampleHeightAtEngine(x, z);
          if (!sample) return;
          path.push(new Vector3(x, sample.y + 0.38, z));
        }
      }
    }
    if (path.length < 2) return;
    const preview = MeshBuilder.CreateTube(
      'construction-preview',
      { path, radius: 0.11, tessellation: 6 },
      this.scene
    );
    preview.isPickable = false;
    this.material.emissiveColor = Color3.FromHexString(color);
    preview.material = this.material;
    this.preview = preview;
  }
  private release() {
    if (this.scene.activeCamera === this.camera)
      this.scene.activeCamera = this.original?.isDisposed() ? null : this.original;
    this.camera.dispose();
    this.onRelease?.();
    this.onRelease = undefined;
  }
  dispose(animate = false, onRelease?: () => void) {
    if (this.scene.isDisposed) return;
    this.onRelease = onRelease;
    const extent = this.flight?.takeoff ? this.flight.elapsed / this.flight.duration : 1;
    this.stopFlight();
    this.preview?.dispose();
    this.boundary?.dispose();
    this.material.dispose();
    if (
      animate &&
      extent > 0 &&
      this.scene.activeCamera === this.camera &&
      this.original &&
      !this.original.isDisposed() &&
      !reducedMotion()
    ) {
      landing.set(this.scene, this);
      this.fly(this.displayed, 420 * extent);
    } else this.release();
  }
}
