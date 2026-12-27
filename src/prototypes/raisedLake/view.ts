import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import '@babylonjs/core/Culling/ray';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { Vector3, Matrix } from '@babylonjs/core/Maths/math.vector';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import type { GridPoint, LabSnapshot, LabView, LabViewCallbacks } from './types';
import './style.css';
import { FramePacer } from './FramePacer';

interface ProjectionHandle {
  projectCell: (x: number, z: number) => { x: number; y: number } | null;
  getDiagnostics: () => { drawCalls: number; renderDPR: number; fps: number; renderP95Ms: number; frameIntervalP95Ms: number; frameIntervalsMs: number[]; activeMeshes: number };
}

declare global {
  interface Window {
    __RAISED_LAKE_VIEW__?: ProjectionHandle;
  }
}

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** Presentation only: every excavation and simulation action goes through callbacks. */
export function createLabView(root: HTMLElement, callbacks: LabViewCallbacks): LabView {
  root.classList.add('raised-lake-root');
  root.innerHTML = `
    <div class="lake-lab">
      <header class="lab-header">
        <div class="lab-brand"><span class="planet-mark" aria-hidden="true">◉</span><div><p class="eyebrow">TERRAFORM TOGETHER · FIELD EXPERIMENT 01</p><h1>Water finds a way.</h1></div></div>
        <span class="experiment-badge">ISOLATED LAB <span aria-hidden="true">↗</span></span>
      </header>
      <main class="lab-layout">
        <section class="scene-panel" aria-label="Interactive Mars reservoir experiment">
          <div class="scene-toolbar"><div class="mode-switch" role="group" aria-label="Interaction mode"><button id="mode-orbit" aria-pressed="true">↔ <span>Orbit</span></button><button id="mode-dig" aria-pressed="false">⌁ <span>Dig channel</span></button></div><button id="reset-camera" class="scene-icon" aria-label="Reset camera" title="Reset camera">⌖</button></div>
          <canvas id="lake-canvas" tabindex="0" aria-label="Mars raised lake. Drag to orbit; choose Dig channel to excavate terrain. Pinch with two fingers to zoom."></canvas>
          <div class="scene-tag lake-tag"><span>01</span> RAISED RESERVOIR</div><div class="scene-tag base-tag"><span>02</span> LOWLAND OUTPOST</div>
          <div class="scene-legend"><span><i class="water-swatch"></i>Finite water</span><span><i class="guide-swatch"></i>Suggested outlet</span></div>
          <div class="scene-bottom"><p id="scene-hint">Drag to look around · scroll or pinch to zoom</p><span id="render-info">LOW · 30 FPS TARGET</span></div>
        </section>
        <aside class="lab-controls" aria-label="Experiment controls" tabindex="0">
          <section class="mission-copy"><p class="eyebrow">YOUR FIRST SPILLWAY</p><h2>A lake. A cut.<br>A consequence.</h2><p>Cut through the marked saddle. Follow the water downhill and watch the outpost.</p></section>
          <div class="transport"><button id="play-pause" aria-label="Pause simulation">Ⅱ <span>Pause</span></button><label for="simulation-speed" class="sr-only">Simulation speed</label><select id="simulation-speed" aria-label="Simulation speed"><option value="1">1× speed</option><option value="2">2× speed</option><option value="4">4× speed</option></select></div>
          <details class="tool-settings" open><summary>EXCAVATION TOOLS <span aria-hidden="true">− / +</span></summary><div class="tool-fields"><label for="brush-radius">Brush radius <output id="radius-value">1.5 cells</output></label><input id="brush-radius" type="range" min="1" max="6" step="0.5" value="1.5"><label for="brush-depth">Cut per stroke <output id="depth-value">1 m</output></label><input id="brush-depth" type="range" min="0.5" max="3" step="0.5" value="1"><p class="tool-note">One finger digs. Two fingers orbit &amp; zoom.<br> Excavation creates space, never water.</p></div></details>
          <section class="telemetry" aria-label="Water conservation measurements"><div class="section-heading"><h3>WATER ACCOUNT</h3><span class="live-dot">LIVE</span></div><div class="water-total"><strong id="stat-volume" data-testid="volume">—</strong><span>m³ remaining</span></div><div class="water-bar"><i id="water-bar-fill"></i></div><dl><div><dt>Initial water</dt><dd id="stat-initial">—</dd></div><div><dt>Lake level (lab datum)</dt><dd id="stat-lake-level">—</dd></div><div><dt>Upstream water</dt><dd id="stat-lake">—</dd></div><div><dt>Downstream water</dt><dd id="stat-basin">—</dd></div><div><dt>Balance residual</dt><dd id="stat-error" data-testid="volume-error">—</dd></div><div><dt>Simulation time</dt><dd id="stat-time" data-testid="time">0.0 s</dd></div></dl><div id="base-status" class="base-status" data-state="dry"><span class="base-status-icon" aria-hidden="true">⌂</span><div><strong id="base-label">OUTPOST · DRY</strong><span>Water over floor: <b id="stat-base-depth" data-testid="base-depth">0.00 m</b></span></div></div></section>
          <div class="save-actions"><button id="save-lab">Save lab</button><button id="reload-lab">Reload save</button></div><div class="settings-row"><label for="render-quality">Rendering</label><select id="render-quality"><option value="low">Low · efficient</option><option value="balanced">Balanced</option></select><button id="reset-lab">Reset lab</button></div>
          <p id="lab-status" class="lab-status" role="status" aria-live="polite">Preparing the reservoir…</p>
          <details class="conditions"><summary>Experiment conditions</summary><p>Closed water budget · Mars gravity. Liquid-supporting temperature and pressure are held constant. This experiment does not model evaporation, freezing, climate or erosion.</p><p>Saves belong only to this prototype. Render quality never changes the water physics. Desktop renderer statistics do not certify iPad performance.</p><p id="solver-info"></p></details>
        </aside>
      </main>
      <footer class="lab-footer"><span>MAKE A PATH. DON’T MAKE WATER.</span><span>Experimental hydrology · no colony save changes</span></footer>
    </div>`;

  function element<T extends HTMLElement = HTMLElement>(id: string): T {
    const found = root.querySelector<T>(`#${id}`);
    if (!found) throw new Error(`Missing lab element: ${id}`);
    return found;
  }
  const canvas = element<HTMLCanvasElement>('lake-canvas');
  // Layout is measured only after viewport invalidation, never between label writes.
  let canvasRect: DOMRect | undefined;
  let canvasRectDirty = true;
  const invalidateCanvasRect = () => { canvasRectDirty = true; };
  function getCanvasRect() {
    if (!canvasRect || canvasRectDirty) {
      canvasRect = canvas.getBoundingClientRect();
      canvasRectDirty = false;
    }
    return canvasRect;
  }
  const scenePanel = root.querySelector<HTMLElement>('.scene-panel')!;
  const radiusInput = element<HTMLInputElement>('brush-radius');
  const depthInput = element<HTMLInputElement>('brush-depth');
  const pauseButton = element<HTMLButtonElement>('play-pause');
  const resetButton = element<HTMLButtonElement>('reset-lab');
  const orbitButton = element<HTMLButtonElement>('mode-orbit');
  const digButton = element<HTMLButtonElement>('mode-dig');
  const qualityInput = element<HTMLSelectElement>('render-quality');
  const lakeTag = root.querySelector<HTMLElement>('.lake-tag')!;
  const baseTag = root.querySelector<HTMLElement>('.base-tag')!;
  const cleanups: Array<() => void> = [];
  const listen = <K extends keyof HTMLElementEventMap>(target: HTMLElement, name: K, handler: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions) => {
    target.addEventListener(name, handler, options);
    cleanups.push(() => target.removeEventListener(name, handler, options));
  };

  const engine = new Engine(canvas, false, { stencil: false, preserveDrawingBuffer: false, powerPreference: 'low-power' }, false);
  engine.setHardwareScalingLevel(1);
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.105, 0.072, 0.064, 1);
  scene.ambientColor = new Color3(0.24, 0.17, 0.14);
  scene.skipPointerMovePicking = true;
  const camera = new ArcRotateCamera('lab-camera', -Math.PI / 2, 0.73, 90, new Vector3(0, 2, 0), scene);
  camera.minZ = 0.15;
  camera.maxZ = 2000;
  const hemi = new HemisphericLight('sky-light', new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.95;
  hemi.groundColor = new Color3(0.38, 0.20, 0.13);
  const sun = new DirectionalLight('sun', new Vector3(0.6, -1, 0.45), scene);
  sun.intensity = 1.3;
  sun.diffuse = new Color3(1, 0.84, 0.68);

  const soilMaterial = new StandardMaterial('rust-soil', scene);
  soilMaterial.diffuseColor = Color3.White();
  soilMaterial.specularColor = Color3.Black();
  soilMaterial.backFaceCulling = false;
  const waterMaterial = new StandardMaterial('water', scene);
  waterMaterial.diffuseColor = Color3.White();
  waterMaterial.specularColor = new Color3(0.38, 0.65, 0.68);
  waterMaterial.specularPower = 40;
  waterMaterial.alpha = 0.82;
  waterMaterial.backFaceCulling = false;
  const terrain = new Mesh('editable-terrain', scene);
  terrain.material = soilMaterial;
  terrain.isPickable = true;
  const water = new Mesh('finite-water', scene);
  water.material = waterMaterial;
  water.isPickable = false;
  water.hasVertexAlpha = true;

  function material(name: string, color: string) {
    const mat = new StandardMaterial(name, scene);
    mat.diffuseColor = Color3.FromHexString(color);
    mat.specularColor = Color3.Black();
    return mat;
  }
  const cream = material('habitat-ceramic', '#d7c7ab');
  const red = material('habitat-roof', '#a5482b');
  const dark = material('solar-panels', '#1e3f4b');
  const platformMaterial = material('base-platform', '#655a4b');
  const windowMaterial = material('habitat-windows', '#163e49');
  windowMaterial.emissiveColor = new Color3(0.04, 0.16, 0.18);
  const brush = CreateLines('brush-outline', { points: Array.from({ length: 49 }, (_, i) => new Vector3(Math.cos(i * Math.PI / 24), 0, Math.sin(i * Math.PI / 24))) }, scene);
  brush.color = new Color3(1, 0.86, 0.43);
  brush.isPickable = false;
  brush.setEnabled(false);
  let guide: LinesMesh | undefined;
  let snapshot: LabSnapshot | undefined;
  let mode: 'orbit' | 'dig' = 'orbit';
  let positions = new Float32Array();
  let waterPositions = new Float32Array();
  let colors = new Float32Array();
  let waterColors = new Float32Array();
  let normals: number[] = [];
  let indices: number[] = [];
  let previousBed = new Float32Array();
  let buildings: Mesh[] = [];
  let floorMesh: Mesh | undefined;
  let worldSpan = 60;
  let initialized = false;
  let resetArmed = false;
  let resetTimer = 0;
  let disposed = false;
  let lastRender = 0;
  const pacer = new FramePacer(30);
  let frameDrawCalls = 0;
  const frameDurations: number[] = [];
  const frameIntervals: number[] = [];

  function worldPoint(x: number, z: number, y?: number) {
    if (!snapshot) return Vector3.Zero();
    const { width, height, cellSize } = snapshot.layout;
    const ix = clamp(Math.round(x), 0, width - 1);
    const iz = clamp(Math.round(z), 0, height - 1);
    return new Vector3((x - (width - 1) / 2) * cellSize, y ?? snapshot.bed[iz * width + ix], (z - (height - 1) / 2) * cellSize);
  }

  function projectCell(x: number, z: number) {
    if (!snapshot || disposed) return null;
    const rect = getCanvasRect();
    const projected = Vector3.Project(worldPoint(x, z), Matrix.IdentityReadOnly, scene.getTransformMatrix(), camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
    if (projected.z < 0 || projected.z > 1 || !Number.isFinite(projected.x)) return null;
    return { x: rect.left + projected.x / engine.getRenderWidth() * rect.width, y: rect.top + projected.y / engine.getRenderHeight() * rect.height };
  }
  const projectionHandle = Object.freeze({ projectCell, getDiagnostics: () => {
    const ordered = frameDurations.slice().sort((a, b) => a - b);
    const orderedIntervals = frameIntervals.slice().sort((a, b) => a - b);
    const intervalSum = frameIntervals.reduce((sum, duration) => sum + duration, 0);
    return { drawCalls: frameDrawCalls, renderDPR: 1 / engine.getHardwareScalingLevel(), fps: intervalSum > 0 ? frameIntervals.length * 1000 / intervalSum : 0, renderP95Ms: ordered[Math.floor(ordered.length * 0.95)] ?? 0, frameIntervalP95Ms: orderedIntervals[Math.floor(orderedIntervals.length * 0.95)] ?? 0, frameIntervalsMs: frameIntervals.slice(), activeMeshes: scene.getActiveMeshes().length };
  } });
  window.__RAISED_LAKE_VIEW__ = projectionHandle;

  function resetCamera() {
    if (!snapshot) return;
    const min = snapshot.bed.reduce((a, b) => Math.min(a, b), Infinity);
    const max = snapshot.bed.reduce((a, b) => Math.max(a, b), -Infinity);
    camera.setTarget(new Vector3(0, (min + max) * 0.5, 0));
    camera.alpha = -Math.PI / 2;
    camera.beta = 0.73;
    camera.radius = worldSpan * (canvas.clientWidth < canvas.clientHeight ? 1.6 : 1.13);
  }

  function box(name: string, x: number, z: number, y: number, width: number, height: number, depth: number, mat: StandardMaterial) {
    const mesh = CreateBox(name, { width, height, depth }, scene);
    mesh.position.set(x, y + height / 2, z);
    mesh.material = mat;
    mesh.isPickable = false;
    buildings.push(mesh);
    return mesh;
  }

  function createBase() {
    if (!snapshot) return;
    buildings.forEach(mesh => mesh.dispose());
    buildings = [];
    const { base, cellSize } = snapshot.layout;
    const center = worldPoint((base.minX + base.maxX) / 2, (base.minZ + base.maxZ) / 2, base.floor);
    const width = Math.max(3.4, (base.maxX - base.minX + 1) * cellSize);
    const depth = Math.max(3, (base.maxZ - base.minZ + 1) * cellSize);
    const unit = Math.min(width / 7, depth / 5, 2.2);
    floorMesh = box('outpost-slab', center.x, center.z, base.floor - 0.20, width, 0.2, depth, platformMaterial);
    const habX = center.x - width * 0.15;
    box('outpost-habitat', habX, center.z, base.floor + 0.03, unit * 3, unit * 1.6, unit * 2.1, cream);
    box('outpost-roof', habX, center.z, base.floor + unit * 1.63, unit * 3.2, unit * 0.22, unit * 2.35, red);
    box('outpost-door', habX + unit * 0.65, center.z - unit * 1.06, base.floor + 0.03, unit * 0.6, unit * 1.15, unit * 0.05, windowMaterial);
    box('outpost-window', habX - unit * 0.65, center.z - unit * 1.07, base.floor + unit * 0.7, unit * 0.8, unit * 0.5, unit * 0.05, windowMaterial);
    for (let panel = 0; panel < 3; panel++) {
      const panelMesh = box('outpost-solar', center.x + width * 0.29, center.z + (panel - 1) * unit * 0.95, base.floor + unit * 0.45, unit * 1.4, unit * 0.08, unit * 0.75, dark);
      panelMesh.rotation.z = -0.16;
    }
    const mast = CreateCylinder('outpost-antenna', { diameter: unit * 0.08, height: unit * 3.5, tessellation: 6 }, scene);
    mast.position.set(center.x - width * 0.37, base.floor + unit * 1.75, center.z + depth * 0.3);
    mast.material = cream;
    mast.isPickable = false;
    buildings.push(mast);
    box('antenna-crosspiece', mast.position.x, mast.position.z, base.floor + unit * 2.8, unit * 0.9, unit * 0.09, unit * 0.09, cream);
  }

  function initializeGeometry() {
    if (!snapshot) return;
    const { width, height, cellSize } = snapshot.layout;
    worldSpan = Math.max(width, height) * cellSize;
    positions = new Float32Array(width * height * 3);
    waterPositions = new Float32Array(positions.length);
    colors = new Float32Array(width * height * 4);
    waterColors = new Float32Array(colors.length);
    previousBed = new Float32Array(width * height).fill(NaN);
    indices = [];
    for (let z = 0; z < height - 1; z++) for (let x = 0; x < width - 1; x++) {
      const i = z * width + x;
      indices.push(i, i + width, i + 1, i + 1, i + width, i + width + 1);
    }
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.colors = colors;
    data.normals = new Float32Array(positions.length);
    data.applyToMesh(terrain, true);
    const waterData = new VertexData();
    waterData.positions = waterPositions;
    waterData.indices = indices;
    waterData.colors = waterColors;
    const waterNormals = new Float32Array(positions.length);
    for (let i = 1; i < waterNormals.length; i += 3) waterNormals[i] = 1;
    waterData.normals = waterNormals;
    waterData.applyToMesh(water, true);
    createBase();
    resetCamera();
  }

  function updateGeometry() {
    if (!snapshot) return;
    const { width, height, cellSize, guide: route } = snapshot.layout;
    let changed = false;
    for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) {
      const i = z * width + x, p = i * 3, c = i * 4;
      const bed = snapshot.bed[i];
      const depth = snapshot.depth[i];
      if (bed !== previousBed[i]) changed = true;
      previousBed[i] = bed;
      positions[p] = (x - (width - 1) / 2) * cellSize;
      positions[p + 1] = bed;
      positions[p + 2] = (z - (height - 1) / 2) * cellSize;
      const variation = Math.sin(x * 1.7 + z * 3.1) * 0.025 + Math.sin(x * 0.3 - z * 0.5) * 0.035;
      const elevationTint = clamp((bed + 1) / 9, 0, 1);
      colors[c] = 0.43 + elevationTint * 0.29 + variation;
      colors[c + 1] = 0.23 + elevationTint * 0.19 + variation * 0.5;
      colors[c + 2] = 0.15 + elevationTint * 0.11 + variation * 0.3;
      colors[c + 3] = 1;
      waterPositions[p] = positions[p];
      waterPositions[p + 1] = bed + Math.max(0, depth) + 0.025;
      waterPositions[p + 2] = positions[p + 2];
      const deep = clamp(depth / 3, 0, 1);
      waterColors[c] = 0.11 - deep * 0.07;
      waterColors[c + 1] = 0.61 - deep * 0.28;
      waterColors[c + 2] = 0.64 - deep * 0.15;
      waterColors[c + 3] = depth > 0.006 ? clamp(depth * 8, 0.30, 0.95) : 0;
    }
    if (changed) {
      normals = [];
      VertexData.ComputeNormals(positions, indices, normals);
      terrain.updateVerticesData(VertexBuffer.PositionKind, positions, true);
      terrain.updateVerticesData(VertexBuffer.NormalKind, normals);
      terrain.updateVerticesData(VertexBuffer.ColorKind, colors);
      guide?.dispose();
      guide = CreateLines('suggested-spillway', { points: route.map(point => worldPoint(point.x, point.z).add(new Vector3(0, 0.13, 0))) }, scene);
      guide.color = new Color3(0.98, 0.75, 0.34);
      guide.isPickable = false;
    }
    water.updateVerticesData(VertexBuffer.PositionKind, waterPositions, true);
    water.updateVerticesData(VertexBuffer.ColorKind, waterColors);
    if (floorMesh) floorMesh.material = snapshot.stats.baseDepth > 0.04 ? red : platformMaterial;
  }

  function status(message: string, error = false) {
    const output = element('lab-status');
    output.textContent = message;
    output.dataset.error = String(error);
  }

  function setMode(next: 'orbit' | 'dig') {
    mode = next;
    pendingDig = undefined;
    digPointerId = undefined;
    lastDig = undefined;
    strokeCells.clear();
    orbitButton.setAttribute('aria-pressed', String(next === 'orbit'));
    digButton.setAttribute('aria-pressed', String(next === 'dig'));
    canvas.dataset.mode = next;
    element('scene-hint').textContent = next === 'dig' ? 'Drag across the amber guide to cut · two fingers to orbit & zoom' : 'Drag to look around · scroll or pinch to zoom';
    if (next === 'orbit') brush.setEnabled(false);
  }
  listen(orbitButton, 'click', () => setMode('orbit'));
  listen(digButton, 'click', () => setMode('dig'));
  listen(radiusInput, 'input', () => { element('radius-value').textContent = `${radiusInput.value} cells`; });
  listen(depthInput, 'input', () => { element('depth-value').textContent = `${depthInput.value} m`; });
  listen(pauseButton, 'click', () => { if (snapshot) callbacks.pause(!snapshot.paused); });
  listen(element<HTMLSelectElement>('simulation-speed'), 'change', event => callbacks.speed(Number((event.target as HTMLSelectElement).value) as 1 | 2 | 4));
  listen(element('reset-camera'), 'click', resetCamera);
  async function action(button: HTMLButtonElement, task: () => Promise<void>) {
    button.disabled = true;
    try { await task(); } catch (error) { status(error instanceof Error ? error.message : String(error), true); }
    finally { button.disabled = false; }
  }
  listen(element<HTMLButtonElement>('save-lab'), 'click', () => { void action(element('save-lab'), callbacks.save); });
  listen(element<HTMLButtonElement>('reload-lab'), 'click', () => { void action(element('reload-lab'), callbacks.reload); });
  listen(resetButton, 'click', () => {
    if (!resetArmed) {
      resetArmed = true;
      resetButton.textContent = 'Confirm reset';
      resetButton.dataset.armed = 'true';
      status('Press Confirm reset again to replace the current experiment with a fresh reservoir.');
      resetTimer = window.setTimeout(() => { resetArmed = false; resetButton.textContent = 'Reset lab'; delete resetButton.dataset.armed; }, 6000);
      return;
    }
    window.clearTimeout(resetTimer);
    resetArmed = false;
    resetButton.textContent = 'Reset lab';
    delete resetButton.dataset.armed;
    void action(resetButton, callbacks.reset);
  });
  listen(qualityInput, 'change', () => {
    const dpr = qualityInput.value === 'balanced' ? Math.min(window.devicePixelRatio || 1, 1.25) : 1;
    engine.setHardwareScalingLevel(1 / dpr);
    engine.resize();
    element('render-info').textContent = `${qualityInput.value.toUpperCase()} · 30 FPS TARGET`;
  });

  const pointers = new Map<number, { x: number; y: number }>();
  let lastDig: GridPoint | undefined;
  let pendingDig: { id: number; x: number; y: number; point: GridPoint | null } | undefined;
  let digPointerId: number | undefined;
  const strokeCells = new Set<number>();
  let multitouch = false;
  function pick(clientX: number, clientY: number) {
    if (!snapshot) return null;
    const rect = getCanvasRect();
    const hit = scene.pick(clientX - rect.left, clientY - rect.top, mesh => mesh === terrain);
    if (!hit?.hit || !hit.pickedPoint) return null;
    const { width, height, cellSize } = snapshot.layout;
    return { x: hit.pickedPoint.x / cellSize + (width - 1) / 2, z: hit.pickedPoint.z / cellSize + (height - 1) / 2 };
  }
  function digAt(point: GridPoint) {
    if (!snapshot) return;
    const { width, height } = snapshot.layout;
    const radius = clamp(Number(radiusInput.value), 1, 6);
    const amount = clamp(Number(depthInput.value), 0.5, 3);
    const spacing = Math.max(0.25, radius * 0.35);
    const distance = lastDig ? Math.hypot(point.x - lastDig.x, point.z - lastDig.z) : 0;
    if (lastDig && distance < spacing) return;
    const from = lastDig ?? point;
    const count = Math.min(80, Math.max(1, Math.ceil(distance / spacing)));
    for (let i = 1; i <= count; i++) {
      const x = from.x + (point.x - from.x) * i / count;
      const z = from.z + (point.z - from.z) * i / count;
      for (let iz = Math.max(2, Math.ceil(z - radius)); iz <= Math.min(height - 3, Math.floor(z + radius)); iz++) {
        for (let ix = Math.max(2, Math.ceil(x - radius)); ix <= Math.min(width - 3, Math.floor(x + radius)); ix++) {
          if ((ix - x) ** 2 + (iz - z) ** 2 > radius * radius) continue;
          const index = iz * width + ix;
          if (strokeCells.has(index)) continue;
          strokeCells.add(index);
          // Each cell receives the chosen cut depth once, regardless of dab overlap.
          callbacks.dig({ x: ix, z: iz, radius: 0.1, amount });
        }
      }
    }
    lastDig = point;
  }
  function showBrush(point: GridPoint | null) {
    brush.setEnabled(!!point && mode === 'dig');
    if (!point || !snapshot) return;
    brush.position.copyFrom(worldPoint(point.x, point.z)).addInPlace(new Vector3(0, 0.18, 0));
    brush.scaling.setAll(Number(radiusInput.value) * snapshot.layout.cellSize);
  }
  listen(canvas, 'pointerdown', event => {
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    lastDig = undefined;
    strokeCells.clear();
    digPointerId = undefined;
    if (pointers.size > 1) { multitouch = true; pendingDig = undefined; }
    if (mode === 'dig' && pointers.size === 1 && !multitouch && event.button === 0 && (event.pointerType === 'touch' || event.buttons === 1)) {
      const point = pick(event.clientX, event.clientY);
      showBrush(point);
      digPointerId = event.pointerId;
      pendingDig = { id: event.pointerId, x: event.clientX, y: event.clientY, point };
    }
  });
  listen(canvas, 'pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) { if (mode === 'dig') showBrush(pick(event.clientX, event.clientY)); return; }
    event.preventDefault();
    const dx = event.clientX - previous.x, dy = event.clientY - previous.y;
    if (pointers.size >= 2) {
      const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        const oldDistance = Math.hypot(previous.x - other.x, previous.y - other.y);
        const newDistance = Math.hypot(event.clientX - other.x, event.clientY - other.y);
        if (newDistance > 5) camera.radius = clamp(camera.radius * oldDistance / newDistance, worldSpan * 0.24, worldSpan * 3.2);
      }
      camera.alpha -= dx * 0.003;
      camera.beta = clamp(camera.beta - dy * 0.003, 0.18, 1.35);
      brush.setEnabled(false);
    } else if (mode === 'orbit' || (event.buttons & 2) !== 0 || event.pointerId !== digPointerId) {
      camera.alpha -= dx * 0.006;
      camera.beta = clamp(camera.beta - dy * 0.006, 0.18, 1.35);
    } else if (!multitouch) {
      const point = pick(event.clientX, event.clientY);
      showBrush(point);
      if (pendingDig && Math.hypot(event.clientX - pendingDig.x, event.clientY - pendingDig.y) < 3) return;
      if (pendingDig?.point) digAt(pendingDig.point);
      pendingDig = undefined;
      if (point) digAt(point);
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  });
  function endPointer(event: PointerEvent, allowTap: boolean) {
    if (allowTap && !multitouch && digPointerId === event.pointerId && pendingDig?.id === event.pointerId && pendingDig.point) digAt(pendingDig.point);
    pendingDig = undefined;
    digPointerId = undefined;
    strokeCells.clear();
    pointers.delete(event.pointerId);
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (!pointers.size) { multitouch = false; lastDig = undefined; }
  }
  listen(canvas, 'pointerup', event => endPointer(event, true));
  listen(canvas, 'pointercancel', event => endPointer(event, false));
  listen(canvas, 'lostpointercapture', event => { pendingDig = undefined; digPointerId = undefined; strokeCells.clear(); pointers.delete(event.pointerId); if (!pointers.size) { multitouch = false; lastDig = undefined; } });
  listen(canvas, 'wheel', event => { event.preventDefault(); camera.radius = clamp(camera.radius * Math.exp(event.deltaY * 0.0012), worldSpan * 0.24, worldSpan * 3.2); }, { passive: false });
  listen(canvas, 'contextmenu', event => event.preventDefault());
  listen(canvas, 'mousedown', event => event.preventDefault());
  listen(canvas, 'touchmove', event => event.preventDefault(), { capture: true, passive: false });
  listen(canvas, 'keydown', event => {
    if (event.key === 'd' || event.key === 'D') setMode('dig');
    if (event.key === 'o' || event.key === 'O') setMode('orbit');
    if (event.key === 'Escape') { setMode('orbit'); brush.setEnabled(false); }
    if (event.key === '+' || event.key === '=') camera.radius = Math.max(worldSpan * 0.24, camera.radius * 0.9);
    if (event.key === '-') camera.radius = Math.min(worldSpan * 3.2, camera.radius * 1.1);
  });
  const resizeObserver = new ResizeObserver(() => {
    engine.resize();
    invalidateCanvasRect();
  });
  resizeObserver.observe(scenePanel);
  window.addEventListener('resize', invalidateCanvasRect, { passive: true });
  window.addEventListener('scroll', invalidateCanvasRect, { passive: true, capture: true });
  cleanups.push(() => {
    window.removeEventListener('resize', invalidateCanvasRect);
    window.removeEventListener('scroll', invalidateCanvasRect, true);
  });
  const viewport = window.visualViewport;
  for (const event of ['resize', 'scroll'] as const) {
    viewport?.addEventListener(event, invalidateCanvasRect, { passive: true });
    cleanups.push(() => viewport?.removeEventListener(event, invalidateCanvasRect));
  }

  function positionTag(tag: HTMLElement, point: GridPoint) {
    const projected = projectCell(point.x, point.z);
    const rect = getCanvasRect();
    if (!projected || projected.x < rect.left + 40 || projected.x > rect.right - 40 || projected.y < rect.top + 70 || projected.y > rect.bottom - 65) { tag.hidden = true; return; }
    tag.hidden = false;
    const transform = `translate3d(${projected.x - rect.left}px,${projected.y - rect.top - 22}px,0) translate(-50%,-100%)`;
    if (tag.style.transform !== transform) tag.style.transform = transform;
  }
  engine.runRenderLoop(() => {
    const now = performance.now();
    if (!pacer.shouldRender(now)) return;
    getCanvasRect(); // Read any invalidated layout before rendering or moving labels.
    if (lastRender) {
      frameIntervals.push(now - lastRender);
      if (frameIntervals.length > 90) frameIntervals.shift();
    }
    const start = performance.now();
    // Babylon only resets this counter automatically when instrumentation is attached.
    engine._drawCalls.fetchNewFrame();
    scene.render();
    frameDrawCalls = engine._drawCalls.current;
    frameDurations.push(performance.now() - start);
    if (frameDurations.length > 90) frameDurations.shift();
    lastRender = now;
    if (snapshot) {
      positionTag(lakeTag, snapshot.layout.lake);
      const { base } = snapshot.layout;
      positionTag(baseTag, { x: (base.minX + base.maxX) / 2, z: (base.minZ + base.maxZ) / 2 });
    }
  });

  function update(next: LabSnapshot) {
    const dimensionsChanged = snapshot && (snapshot.layout.width !== next.layout.width || snapshot.layout.height !== next.layout.height || snapshot.layout.cellSize !== next.layout.cellSize);
    if (dimensionsChanged) {
      pendingDig = undefined;
      digPointerId = undefined;
      lastDig = undefined;
      strokeCells.clear();
      pointers.clear();
      multitouch = false;
    }
    snapshot = next;
    if (!initialized || dimensionsChanged) { initializeGeometry(); initialized = true; }
    updateGeometry();
    const { stats } = next;
    const setStat = (id: string, value: number, display: string) => { const node = element(id); node.textContent = display; node.dataset.value = String(value); };
    setStat('stat-volume', stats.volume, compact.format(stats.volume));
    element('stat-volume').title = `${number.format(stats.volume)} m³`;
    setStat('stat-initial', stats.initialVolume, `${number.format(stats.initialVolume)} m³`);
    setStat('stat-lake-level', stats.lakeLevel, `${stats.lakeLevel.toFixed(2)} m`);
    setStat('stat-lake', stats.lakeVolume, `${number.format(stats.lakeVolume)} m³`);
    setStat('stat-basin', stats.basinVolume, `${number.format(stats.basinVolume)} m³`);
    setStat('stat-error', stats.volumeError, `${stats.volumeError >= 0 ? '+' : ''}${stats.volumeError.toExponential(2)} m³`);
    setStat('stat-time', stats.time, `${stats.time.toFixed(1)} s`);
    setStat('stat-base-depth', stats.baseDepth, `${stats.baseDepth.toFixed(2)} m`);
    root.dataset.time = String(stats.time);
    root.dataset.volume = String(stats.volume);
    root.dataset.volumeError = String(stats.volumeError);
    root.dataset.baseDepth = String(stats.baseDepth);
    element('water-bar-fill').style.width = `${clamp(stats.volume / Math.max(1, stats.initialVolume), 0, 1) * 100}%`;
    const baseState = stats.baseDepth > 0.04 ? 'flooded' : stats.baseDepth > 0.005 ? 'wet' : 'dry';
    element('base-status').dataset.state = baseState;
    element('base-label').textContent = baseState === 'flooded' ? 'OUTPOST · FLOODING' : baseState === 'wet' ? 'WATER AT FLOOR' : 'OUTPOST · DRY';
    pauseButton.innerHTML = next.paused ? '▶ <span>Play</span>' : 'Ⅱ <span>Pause</span>';
    pauseButton.setAttribute('aria-label', next.paused ? 'Play simulation' : 'Pause simulation');
    pauseButton.dataset.paused = String(next.paused);
    element<HTMLSelectElement>('simulation-speed').value = String(next.speed);
    const ordered = frameDurations.slice().sort((a, b) => a - b);
    const p95 = ordered[Math.floor(ordered.length * 0.95)] ?? 0;
    const metrics = projectionHandle.getDiagnostics();
    element('solver-info').textContent = `Worker step: ${next.workerMs.toFixed(1)} ms · CPU render submission p95: ${p95.toFixed(1)} ms. Render interval p95: ${metrics.frameIntervalP95Ms.toFixed(1)} ms; recent mean: ${metrics.fps.toFixed(1)} frames/s (${frameIntervals.length} intervals, up to 90). ${next.slow ? 'Catch-up bounded to maintain stable steps.' : ''}`;
  }

  return {
    update,
    status,
    dispose() {
      disposed = true;
      window.clearTimeout(resetTimer);
      resizeObserver.disconnect();
      cleanups.forEach(cleanup => cleanup());
      if (window.__RAISED_LAKE_VIEW__ === projectionHandle) delete window.__RAISED_LAKE_VIEW__;
      engine.stopRenderLoop();
      scene.dispose();
      engine.dispose();
      root.replaceChildren();
      root.classList.remove('raised-lake-root');
    },
  };
}
