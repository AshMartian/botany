import {
  Camera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  FreeCamera,
  HemisphericLight,
  LoadAssetContainerAsync,
  Scene,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { createBuildingModel } from '@/models/building/BuildingModel';
import type { IBuildObject, ProceduralBuildingPreset } from '@/models/building/BuildObject';
import { detailModel, setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { performanceService } from './PerformanceService';

// The same lighting, camera fit and render budget apply to catalog pieces and buildings.
export type PreviewModel = (scene: Scene) => TransformNode | Promise<TransformNode>;
type ExhibitSource = IBuildObject | PreviewModel;

// The world prefab cache instantiates meshes in the player's scene. Import the
// same authored GLB into this virtual scene so no live placement hooks can run.
async function model(bp: ExhibitSource, scene: Scene) {
  if (typeof bp === 'function') return bp(scene);
  const name = 'ghost_catalog_' + bp.id;
  if (bp.prefabPath) {
    try {
      const asset = await LoadAssetContainerAsync(bp.prefabPath, scene);
      if (scene.isDisposed) {
        asset.dispose();
        return;
      }
      asset.addAllToScene();
      const root = new TransformNode(name, scene);
      for (const node of asset.rootNodes) node.parent = root;
      for (const mesh of asset.meshes) detailModel(mesh, true);
      return root;
    } catch {
      if (scene.isDisposed) return;
    }
  }
  return createBuildingModel({ ...bp, prefabPath: '' }, name, scene);
}

// A fixed orthographic fit over a complete revolution. Using the real radial
// silhouette avoids both empty corners around domes and breathing on long rovers.
function measure(root: TransformNode) {
  const { min, max } = root.getHierarchyBoundingVectors();
  const center = Vector3.Center(min, max);
  const width = Math.max(max.x - min.x, max.z - min.z, 0.1);
  const tilt = Math.max(0.28, 0.55 - (0.18 * (max.y - min.y)) / width);
  const rise = Math.sin(tilt),
    run = Math.cos(tilt);
  let radius = 0.01,
    contact = 0,
    top = -Infinity,
    bottom = Infinity;
  const v = new Vector3();
  for (const mesh of root.getChildMeshes()) {
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions || !mesh.isVisible || !mesh.isEnabled()) continue;
    const matrix = mesh.getWorldMatrix();
    for (let i = 0; i < positions.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        positions[i],
        positions[i + 1],
        positions[i + 2],
        matrix,
        v
      );
      const r = Math.sqrt((v.x - center.x) ** 2 + (v.z - center.z) ** 2);
      radius = Math.max(radius, r);
      if (v.y <= min.y + (max.y - min.y) * 0.1) contact = Math.max(contact, r);
      top = Math.max(top, v.y * run + r * rise);
      bottom = Math.min(bottom, v.y * run - r * rise);
    }
    mesh.freezeWorldMatrix();
  }
  if (!Number.isFinite(top - bottom)) throw new Error('Blueprint has no visible geometry.');
  center.y = (top + bottom) / (2 * run);
  return {
    center,
    radius,
    contact: Math.max(radius * 0.26, contact),
    rise,
    run,
    height: top - bottom,
    base: (center.y - min.y) * run,
  };
}

// Start with the cab, airlock or broad side of the blades visible. The same
// angle is the static product portrait when reduced motion is enabled.
const portraits: Partial<Record<ProceduralBuildingPreset, number>> = {
  hauler: 2.1,
  excavator: 0.98,
  industrial_factory: 0.52,
  wind_turbine: 0.28,
  floodlight: 1.06,
  power_pylon: -0.76,
  powerpack: 0.52,
  commons: -0.89,
  habitat_dome: 0.46,
  solar_array: 0.51,
  replicator: -0.85,
  air_terminal: 0.63,
  carbon_vault: -0.5,
  solar_mirror: 0.36,
};

class Exhibit {
  private camera: FreeCamera;
  private key: DirectionalLight;
  private rim: DirectionalLight;
  private bounds?: ReturnType<typeof measure>;
  private scene: Scene;
  private ready = false;
  private angle: number;
  last = 0;
  private started = performance.now();

  constructor(
    engine: Engine,
    private card: HTMLCanvasElement,
    blueprint: ExhibitSource
  ) {
    const preset = typeof blueprint === 'function' ? undefined : blueprint.proceduralPreset;
    this.angle =
      typeof blueprint === 'function' ? 0.72 + Math.PI : (portraits[preset ?? 'generic'] ?? 0.72);
    const scene = new Scene(engine, { virtual: true });
    this.scene = scene;
    scene.clearColor = new Color4(0, 0, 0, 0);
    scene.doNotHandleCursors = true;
    scene.detachControl();
    setSurfaceQuality(scene, 'balanced');
    const camera = new FreeCamera('catalog', new Vector3(10, 8, 12), scene);
    this.camera = camera;
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.minZ = 0.05;
    camera.maxZ = 1024;
    const sky = new HemisphericLight('softbox', Vector3.Up(), scene);
    sky.diffuse = new Color3(0.83, 0.91, 1);
    sky.groundColor = new Color3(0.52, 0.49, 0.52);
    sky.intensity = 1.1;
    this.key = new DirectionalLight('key', new Vector3(0.65, -0.75, -0.7), scene);
    this.key.diffuse = new Color3(1, 0.92, 0.83);
    this.key.intensity = 2.75;
    this.rim = new DirectionalLight('rim', new Vector3(-0.6, -0.27, 0.8), scene);
    this.rim.diffuse = new Color3(0.48, 0.84, 1);
    this.rim.intensity = 2.4;
    model(blueprint, scene)
      .then((root) => {
        if (root && !scene.isDisposed)
          this.bounds = performanceService.measure('build.gallery.fit', () => measure(root));
      })
      .catch(() => {
        if (!scene.isDisposed) this.fail();
      });
  }
  draw(buffer: HTMLCanvasElement, now: number, width: number, h: number) {
    if (!this.ready) {
      if (!this.bounds || !this.scene.isReady()) {
        if (now - this.started > 12000) this.fail();
        return;
      }
      this.ready = true;
    }
    const bounds = this.bounds;
    if (!bounds) return;
    const { center, radius, contact, height, rise, run, base } = bounds;
    // Resizing clears a canvas. Keep the last image visible until its replacement is ready.
    if (this.card.width !== width || this.card.height !== h) {
      this.card.width = width;
      this.card.height = h;
    }
    const aspect = width / h;
    const half = Math.max(height * 0.56, (radius * 1.1) / aspect);
    const distance = height + radius * 2 + 2;
    if (this.last) this.angle += Math.min(180, now - this.last) * 0.00019;
    const s = Math.sin(this.angle),
      c = Math.cos(this.angle);
    const camera = this.camera;
    camera.orthoLeft = -half * aspect;
    camera.orthoRight = half * aspect;
    camera.orthoBottom = -half;
    camera.orthoTop = half;
    camera.position.set(
      center.x + distance * run * s,
      center.y + distance * rise,
      center.z + distance * run * c
    );
    camera.setTarget(center);
    this.key.direction.set(-0.8 * s - 0.72 * c, -0.96, -0.8 * c + 0.72 * s);
    this.rim.direction.set(0.7 * s + 0.6 * c, -0.25, 0.7 * c - 0.6 * s);
    this.scene.render(false, true);
    const ctx = this.card.getContext('2d');
    if (!ctx) return this.fail();
    ctx.clearRect(0, 0, width, h);
    const scale = h / (2 * half);
    ctx.save();
    ctx.translate(width / 2, h / 2 + base * scale);
    ctx.scale(contact * scale * 1.13, contact * rise * scale * 1.1);
    const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    shadow.addColorStop(0, 'rgba(0,5,11,.78)');
    shadow.addColorStop(0.65, 'rgba(0,5,11,.48)');
    shadow.addColorStop(1, 'rgba(0,5,11,0)');
    ctx.fillStyle = shadow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(buffer, 0, 0, width, h);
    this.last = now;
    if (this.card.dataset.preview !== 'ready') this.card.dataset.preview = 'ready';
  }
  fail() {
    this.card.dataset.preview = 'unavailable';
    this.last = Infinity;
    this.dispose();
  }
  dispose() {
    if (!this.scene.isDisposed) this.scene.dispose();
  }
}

// One WebGL context, one drawing buffer, visible cards only. Budget model
// creation and copies across frames to leave room for the colony underneath.
class Gallery {
  private buffer = document.createElement('canvas');
  // The card already downsamples a 2× image. MSAA on the shared buffer can drop
  // parts of a model when ANGLE resolves several canvas copies in one frame.
  private engine = new Engine(this.buffer, false, { alpha: true, stencil: false });
  private still = window.matchMedia('(prefers-reduced-motion: reduce)');
  private cards = new Map<
    HTMLCanvasElement,
    { blueprint: ExhibitSource; item?: Exhibit; width: number; height: number }
  >();
  private frame = 0;
  private resize =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          for (const { target } of entries) this.size(target as HTMLCanvasElement);
        });
  private size(card: HTMLCanvasElement) {
    const entry = this.cards.get(card);
    const width = card.clientWidth;
    const height = card.clientHeight;
    if (!entry || !width || !height) return;
    const scale = Math.min(2, 512 / width, 384 / height);
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    if (entry.width === w && entry.height === h) return;
    entry.width = w;
    entry.height = h;
    // Still images need another frame following a resize as well.
    if (entry.item && Number.isFinite(entry.item.last)) entry.item.last = 0;
    this.request();
  }
  constructor() {
    this.engine.setSize(704, 480);
    this.still.addEventListener('change', this.request);
  }
  private request = () => {
    if (!this.frame && this.cards.size) this.frame = requestAnimationFrame(this.tick);
  };
  private tick = (now: number) => {
    const started = performanceService.begin();
    try {
      this.drawFrame(now);
    } finally {
      performanceService.end('build.gallery', started);
    }
  };
  private drawFrame(now: number) {
    this.frame = 0;
    const start = performance.now();
    const interval = this.cards.size > 3 ? 70 : 38;
    let drew = 0;
    let pending = false;
    for (const [card, entry] of this.cards) {
      if (card.dataset.preview === 'unavailable') continue;
      if (!entry.item) {
        try {
          entry.item = new Exhibit(this.engine, card, entry.blueprint);
        } catch {
          card.dataset.preview = 'unavailable';
        }
        pending = true;
        break;
      }
      const item = entry.item;
      if (item.last && this.still.matches) continue;
      pending ||= !this.still.matches;
      if (item.last && now - item.last < interval) continue;
      try {
        item.draw(this.buffer, now, entry.width, entry.height);
      } catch {
        item.fail();
      }
      pending ||= !item.last;
      if (item.last === now) {
        this.cards.delete(card);
        this.cards.set(card, entry);
        drew++;
      }
      if (drew >= 3 || performance.now() - start > 5) {
        pending = true;
        break;
      }
    }
    if (pending) this.request();
  }
  add(card: HTMLCanvasElement, blueprint: ExhibitSource) {
    if (card.dataset.preview !== 'ready') card.dataset.preview = 'loading';
    const entry = { blueprint, width: card.width, height: card.height };
    this.cards.set(card, entry);
    this.size(card);
    this.resize?.observe(card);
    this.request();
    return () => {
      if (this.cards.get(card) !== entry) return;
      this.resize?.unobserve(card);
      this.cards.get(card)?.item?.dispose();
      this.cards.delete(card);
      if (this.cards.size) return;
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      // Keep the shared context alive for the gallery lifetime. A fixed idle
      // delay cannot establish that Babylon's asynchronous shaders have drained.
      // All exhibits and observers are released; request() schedules no empty work.
      this.resize?.disconnect();
    };
  }
}

let gallery: Gallery | undefined;
export function showBlueprint(card: HTMLCanvasElement, blueprint: ExhibitSource) {
  try {
    if (typeof WebGLRenderingContext !== 'undefined')
      return (gallery ??= new Gallery()).add(card, blueprint);
  } catch {
    /* Keep placement controls available on devices without a spare context. */
  }
  card.dataset.preview = 'unavailable';
}
