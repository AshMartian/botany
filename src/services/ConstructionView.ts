import {
  Color3,
  FreeCamera,
  Matrix,
  MeshBuilder,
  StandardMaterial,
  Vector3,
  Viewport,
  type Camera,
  type Scene,
  type Mesh,
} from '@babylonjs/core';
import { distance } from '@/models/building/SitePlan';
import type { Point2 } from '@/models/machines/Spatial';

/** A temporary camera on the live scene. Player camera and controls stay intact. */
export class ConstructionView {
  private original: Camera | null;
  private camera: FreeCamera;
  private target: Point2;
  private pitch = 0.92;
  private yaw = 0;
  private radius = 30;
  private haulView = false;
  private preview?: Mesh;
  private boundary?: Mesh;
  private material: StandardMaterial;
  private groundY: number;
  constructor(
    private scene: Scene,
    private home: Point2 & { y: number }
  ) {
    this.original = scene.activeCamera;
    const forward = this.original?.getForwardRay().direction;
    if (forward) this.yaw = Math.atan2(forward.x, forward.z);
    this.camera = new FreeCamera('construction-view', Vector3.Zero(), scene);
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
  private update() {
    const { x, z } = this.target;
    this.groundY = window.terrainManager?.sampleHeightAtEngine(x, z)?.y ?? this.groundY;
    const focus = new Vector3(x, this.groundY + 1, z);
    // Fitting a long route on a narrow screen can otherwise put the camera above
    // 200 m of dust. Keep the visible ground span while bringing the lens closer.
    // Limit the wider angle as the player orbits toward the horizon.
    const halfSpan = this.radius * Math.tan(0.94 / 2);
    const halfFov = this.haulView
      ? Math.max(0.94 / 2, Math.min(1.1, this.pitch - 0.2, Math.atan(halfSpan / 65)))
      : 0.94 / 2;
    const distance = halfSpan / Math.tan(halfFov);
    this.camera.fov = 2 * halfFov;
    const horizontal = distance * Math.cos(this.pitch);
    this.camera.position.set(
      x - horizontal * Math.sin(this.yaw),
      focus.y + distance * Math.sin(this.pitch),
      z - horizontal * Math.cos(this.yaw)
    );
    this.camera.setTarget(focus);
    this.camera.getViewMatrix(true);
    this.camera.getProjectionMatrix(true);
  }
  frame(p: Point2 = this.home, radius = 30, top = false) {
    this.haulView = false;
    this.target = { x: p.x, z: p.z };
    // Fit the same working area on portrait screens without clipping the room handles.
    const portrait = window.innerHeight / (window.innerWidth * this.camera.viewport.width);
    this.radius = Math.min(100, radius * Math.max(1, portrait * (top ? 0.8 : 1)));
    this.pitch = top ? 1.4 : 0.92;
    this.update();
  }
  /** Show the order and its live path in the area left between the toolbar and inspector. */
  frameHaul(points: Point2[], stacked: boolean) {
    if (!points.length) return;
    const w = window.innerWidth * this.camera.viewport.width,
      h = window.innerHeight;
    const portrait = stacked && h > w;
    this.haulView = portrait;
    if (portrait && points.length >= 2) {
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
    const width = Math.max(100, w - (stacked ? 110 : 172)),
      height = Math.max(95, h * (stacked ? 0.25 : 0.84) - 90);
    this.pitch = 1.5;
    this.radius = Math.min(
      340,
      Math.max(23, (h * span(across)) / width, (h * span(along)) / height)
    );
    const z = mid(along) - this.radius * (stacked ? 0.12 : 0.04);
    this.target = { x: mid(across) * c + z * s, z: z * c - mid(across) * s };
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
    this.camera.viewport = new Viewport(0, 0, Math.min(1, Math.max(0.35, width)), 1);
    this.camera.getProjectionMatrix(true);
  }
  get viewportWidth() {
    return this.camera.viewport.width * window.innerWidth;
  }
  orbit(dx: number, dy: number) {
    this.yaw += dx * 0.007;
    this.pitch = Math.min(1.5, Math.max(0.36, this.pitch + dy * 0.006));
    this.update();
  }
  zoom(factor: number) {
    this.radius = Math.max(7, Math.min(Math.max(136, this.radius), this.radius * factor));
    this.update();
  }
  pan(dx: number, dy: number) {
    const s = this.radius / window.innerHeight,
      c = Math.cos(this.yaw),
      t = Math.sin(this.yaw);
    const next = {
      x: this.target.x + s * (-dx * c + dy * t),
      z: this.target.z + s * (dx * t + dy * c),
    };
    if (distance(next, this.home) <= 80) {
      this.target = next;
      this.update();
    }
  }
  project(point: Point2, height = 0, ground?: number) {
    const viewport = this.camera.viewport.toGlobal(window.innerWidth, window.innerHeight);
    const p = this.screenPoint(point, height, ground, viewport);
    if (!p) return;
    if (
      p.x < viewport.x ||
      p.x > viewport.x + viewport.width ||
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
    const r = this.ray(x, y);
    if (Math.abs(r.direction.y) < 1e-5) return;
    const t = (height - r.origin.y) / r.direction.y;
    if (t <= 0 || t > 180) return;
    const p = r.origin.add(r.direction.scale(t));
    if (distance(p, this.home) <= 80) return { x: p.x, z: p.z };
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
    // Only pick on a click or drop. Per-frame scene traversal is costly in mature colonies.
    const hit = this.scene.pickWithRay(
      this.ray(x, y),
      (m) => m.isEnabled() && m.isVisible && !!(m.metadata?.buildingId || m.metadata?.siteLineId)
    );
    const meta = hit?.pickedMesh?.metadata;
    return {
      site: meta?.buildingId as string | undefined,
      line: meta?.siteLineId as string | undefined,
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
  draw(points: Point2[], color: string) {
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
        const sample = window.terrainManager?.sampleHeightAtEngine(x, z);
        if (!sample) return;
        path.push(new Vector3(x, sample.y + 0.38, z));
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
  dispose() {
    if (this.scene.isDisposed) return;
    if (this.scene.activeCamera === this.camera) this.scene.activeCamera = this.original;
    this.preview?.dispose();
    this.boundary?.dispose();
    this.material.dispose();
    this.camera.dispose();
  }
}
