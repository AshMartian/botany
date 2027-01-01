// Synthetic rig/receipt timeline, never a colony or terrain-credit claim.
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  InstancedMesh,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
  Viewport,
} from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { createProceduralBuilding } from '../../src/models/building/ProceduralBuildingBuilder';
import { getBackhoeRig, poseBackhoeContact } from '../../src/models/building/BackhoeRig';
import { backhoeMotion } from '../../src/models/terrain/BackhoeMotion';
import type { ScoopContact } from '../../src/models/terrain/BackhoeMotion';
import type { ProductionUnit } from '../../src/models/machines/Production';
import { BackhoeSoilView } from '../../src/services/BackhoeSoilView';
import { updateOreRig } from '../../src/models/building/OreRig';
import { drillPose } from '../../src/models/machines/OreDrill';
import { activeOreFrame, engineToOre } from '../../src/models/terrain/OreCoordinates';
import WorldManager from '../../src/models/terrain/WorldManager';
import type { ProductionSite } from '../../src/models/machines/Production';
import type { OreDeposit } from '../../src/models/terrain/UndergroundOre';
import { TerrCToolMotion, TERR_C_TRAVEL_CONTACT } from '../../src/services/TerrCToolMotion';
import { TerrCHopperView } from '../../src/services/TerrCHopperView';
import { TerrCTrackMotion, poseTerrCTracks } from '../../src/models/building/TerrCTracks';

setActivePinia(createPinia());
const canvas = document.querySelector('canvas');
if (!canvas) throw Error('Terr-C fixture requires a canvas');
const engine = new Engine(canvas, true, { preserveDrawingBuffer: true, stencil: true });
const scene = new Scene(engine);
scene.clearColor = new Color4(0.12, 0.16, 0.19, 1);
const side = new ArcRotateCamera('side', 0, 1.25, 20, new Vector3(0, 0.6, 3.75), scene);
const threeQuarter = new ArcRotateCamera(
  'three-quarter',
  -1.05,
  1.05,
  20,
  side.target.clone(),
  scene
);
side.viewport = new Viewport(0, 0, 0.5, 1);
threeQuarter.viewport = new Viewport(0.5, 0, 0.5, 1);
scene.activeCameras = [side, threeQuarter];
const sun = new DirectionalLight('sun', new Vector3(-0.6, -1, 0.25), scene);
sun.intensity = 2.2;
sun.diffuse = new Color3(1, 0.84, 0.69);
new HemisphericLight('sky', Vector3.Up(), scene).intensity = 0.8;
function finish(name: string, color: string) {
  const material = new PBRMaterial(name, scene);
  material.albedoColor = Color3.FromHexString(color);
  material.roughness = 0.95;
  return material;
}
const groundMaterial = finish('fixture-soil', '#95694d');
const floorMaterial = finish('fixture-cut-floor', '#674c3c');
const yard = new TransformNode('fixture-yard', scene);
// A static, declared shallow work recess; no simulated excavation is implied.
function patch(name: string, x0: number, x1: number, z0: number, z1: number, y: number) {
  const mesh = MeshBuilder.CreateGround(name, { width: x1 - x0, height: z1 - z0 }, scene);
  mesh.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
  mesh.parent = yard;
  mesh.layerMask = 2;
  mesh.material = y < 0 ? floorMaterial : groundMaterial;
}
patch('ground-left', -15, -0.9, -15, 15, 0);
patch('ground-right', 0.9, 15, -15, 15, 0);
patch('ground-front', -0.9, 0.9, -15, 3.3, 0);
patch('ground-back', -0.9, 0.9, 5.9, 15, 0);
patch('static-cut-floor', -0.9, 0.9, 3.3, 5.9, -0.15);
const walls = new Mesh('static-cut-walls', scene);
const wallData = new VertexData();
wallData.positions = [
  -0.9, 0, 3.3, -0.9, -0.15, 3.3, -0.9, -0.15, 5.9, -0.9, 0, 5.9, 0.9, 0, 3.3, 0.9, -0.15, 3.3, 0.9,
  -0.15, 5.9, 0.9, 0, 5.9,
];
wallData.indices = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6];
wallData.normals = [];
VertexData.ComputeNormals(wallData.positions, wallData.indices, wallData.normals);
wallData.applyToMesh(walls);
walls.parent = yard;
walls.layerMask = 2;
side.layerMask = 1;
threeQuarter.layerMask = 3;
walls.material = floorMaterial;
floorMaterial.backFaceCulling = false;

const root = createProceduralBuilding('excavator', 'motion_probe', scene);
const backhoe = root.getChildTransformNodes(false).map(getBackhoeRig).find(Boolean);
const driveNode = scene.getTransformNodeByName('motion_probe_auger_drive');
if (!backhoe || !driveNode) throw Error('Actual Terr-C backhoe/auger rig was not built');
const rig = backhoe;
const drive = driveNode;
const driveRest = drive.position.clone();
const crawler = scene.getTransformNodeByName('motion_probe_crawler');
const belts = scene.getMeshByName('motion_probe_track_belts');
if (!crawler || !(belts instanceof Mesh)) throw Error('Actual Terr-C track rig was not built');
const crawlerNode = crawler,
  trackMesh = belts;
let tracks = new TerrCTrackMotion(crawlerNode, trackMesh);
const soil = new BackhoeSoilView(rig);
let hopper = new TerrCHopperView(root);
const bucketMesh = rig.bucket
  .getChildMeshes(true)
  .find((m) => m instanceof Mesh && m.name.endsWith('_batch')) as Mesh;
if (!bucketMesh) throw Error('Actual bucket batch is missing');
const positions = bucketMesh.getVerticesData(VertexBuffer.PositionKind);
if (!positions) throw Error('Actual bucket positions are unavailable');
const allSteel: Vector3[] = [],
  toothVertices: Vector3[] = [];
const unique = new Set<string>();
for (let i = 0; i < positions.length; i += 3) {
  const point = Vector3.FromArray(positions, i),
    key = point.asArray().join(':');
  if (unique.has(key)) continue;
  unique.add(key);
  allSteel.push(point);
  // Current shipped tooth boxes: fixed material vertices, not a changing minimum.
  if (point.y < -0.64 && point.z < -0.5) toothVertices.push(point);
}
if (toothVertices.length < 12)
  throw Error('Tooth anatomy changed; review the fixture vertex region');

const diagnostics = new TransformNode('diagnostics', scene);
const pullArrow = MeshBuilder.CreateLines(
  'intended-inward-cut',
  {
    points: [
      new Vector3(0, 0.08, 5),
      new Vector3(0, 0.08, 3.9),
      new Vector3(-0.15, 0.08, 4.15),
      new Vector3(0, 0.08, 3.9),
      new Vector3(0.15, 0.08, 4.15),
    ],
  },
  scene
);
pullArrow.parent = diagnostics;
pullArrow.color = Color3.Green();
const toothMarker = MeshBuilder.CreateSphere(
  'fixed-tooth-marker',
  { diameter: 0.12, segments: 8 },
  scene
);
const heelMarker = MeshBuilder.CreateSphere(
  'fixed-heel-marker',
  { diameter: 0.12, segments: 8 },
  scene
);
toothMarker.parent = diagnostics;
heelMarker.parent = diagnostics;
toothMarker.material = finish('cyan-marker', '#32edf1');
heelMarker.material = finish('red-marker', '#fb453b');
const overlay = document.createElement('div');
overlay.style.cssText =
  'position:fixed;inset:0;pointer-events:none;color:#f5f5ed;font:14px system-ui;text-shadow:0 1px 3px #000';
overlay.innerHTML =
  '<span style="position:absolute;left:16px;top:12px">SIDE · terrain cutaway · same timeline</span><span style="position:absolute;left:calc(50% + 16px);top:12px">THREE-QUARTER · same timeline</span><span data-phase style="position:absolute;left:16px;bottom:12px"></span><span data-diagnostic style="position:absolute;left:16px;bottom:38px">Diagnostic only: green inward pull · cyan teeth · red heel</span><span style="position:absolute;right:16px;bottom:12px">Synthetic rig/receipts · no terrain or stock awards</span>';
document.body.append(overlay);
const phaseLabel = overlay.querySelector('[data-phase]') as HTMLElement;
const diagnosticLabel = overlay.querySelector('[data-diagnostic]') as HTMLElement;

const cut: ScoopContact = { start: { x: 0, y: -0.15, z: 5 }, end: { x: 0, y: -0.15, z: 3.9 } };
const duration = 31.4,
  hz = 60;
const travelEnd = new Vector3(0.9, 0, -0.6);
let tick = 0,
  yaw = 0,
  reversed = false,
  diagnostic = false;
let controller = new TerrCToolMotion(rig, drive, 'bucket', 0);
let motion = backhoeMotion(0.52, cut);
let playStart = 0,
  playing = false,
  playDuration = duration;
let samples: Record<string, unknown>[] = [],
  lastSample = -1;
let resolvePlay: ((value: unknown) => void) | undefined;
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const smooth = (n: number) => {
  const t = clamp(n);
  return t * t * (3 - 2 * t);
};
function rootFrame(time: number) {
  const u = smooth((time - 25) / 3);
  const rotation = Matrix.RotationY(yaw);
  root.position.copyFrom(Vector3.TransformCoordinates(travelEnd.scale(u), rotation));
  root.rotation.y = yaw + 0.6 * u;
  root.computeWorldMatrix(true);
}
function unitAt(time: number): ProductionUnit {
  const delivered = Math.min(2, Math.max(0, Math.floor(time / 5)));
  const amount = time >= 31 ? 0 : 4 + delivered;
  return {
    stock: {},
    batches: 0,
    progress: 0,
    terrC: {
      position: { x: 0, y: 0, z: 0 },
      work: { x: 0, y: 0, z: 0 },
      trail: [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: 1 },
      ],
      cursor: 0,
      phase: 'return',
      yaw: 0,
      route: { position: 0, work: 1, unload: 0 },
      ...(amount ? { hopper: { Regolith: amount } } : {}),
      ...(time >= 28 && time < 31
        ? { unloading: { elapsed: time - 28, amount: 6, destination: 'home' as const } }
        : {}),
    },
  };
}
function oreAt(time: number) {
  const home = WorldManager.toGlobal(Vector3.Zero());
  const site: ProductionSite = {
    id: 'motion_probe',
    blueprintId: 'excavator_01',
    position: Vector3.Zero(),
    globalPosition: { x: home.x, y: home.y, z: home.z },
  };
  const nativeCenter = engineToOre(
    Vector3.TransformCoordinates(new Vector3(0, -6, 10), Matrix.RotationY(yaw))
  );
  const surface = engineToOre(new Vector3(0, 0, 0));
  const deposit: OreDeposit = {
    id: 'synthetic-vein',
    itemId: 'iron_ore',
    center: { x: nativeCenter.x, y: nativeCenter.y, z: nativeCenter.z },
    frame: activeOreFrame(),
    surfaceY: surface.y,
    radius: 3.75,
    capacity: 48,
    spent: 0,
  };
  const unit: ProductionUnit = {
    stock: {},
    batches: 0,
    progress: Math.min(5, Math.max(0, (time - 13.6) * 1.6)),
    oreCursor: 7,
    oreDepositId: deposit.id,
    drill: { phase: 'boring', travel: 1, stroke: 7 },
  };
  if (!drillPose(site, deposit, unit))
    throw Error('Authored ore workplan rejected: ' + JSON.stringify({ site, deposit }));
  return { site, deposit, unit };
}
function reset() {
  const savedOre = oreAt(0);
  updateOreRig(drive, savedOre.site, undefined, undefined, 0);
  hopper.dispose();
  hopper = new TerrCHopperView(root);
  tick = 0;
  drive.position.copyFrom(driveRest);
  drive.rotation.setAll(0);
  root.rotationQuaternion = null;
  rootFrame(0);
  poseTerrCTracks(trackMesh, 0, 0);
  tracks = new TerrCTrackMotion(crawlerNode, trackMesh);
  yard.rotation.y = yaw;
  pullArrow.rotation.y = yaw;
  const target = Vector3.TransformCoordinates(new Vector3(0, 0.6, 3.75), Matrix.RotationY(yaw));
  side.target.copyFrom(target);
  threeQuarter.target.copyFrom(target);
  side.alpha = -yaw;
  threeQuarter.alpha = -1.05 - yaw;
  hopper.setHomeReceiver(
    Vector3.TransformCoordinates(travelEnd, yard.computeWorldMatrix(true)),
    Quaternion.RotationYawPitchRoll(yaw + 0.6, 0, 0)
  );
  soil.clear();
  poseBackhoeContact(rig, Vector3.FromArray([cut.start.x, cut.start.y, cut.start.z]), 0);
  controller = new TerrCToolMotion(rig, drive, 'bucket', 0);
  step(0, 0);
}
function step(time: number, dt: number) {
  rootFrame(time);
  // Complete the exact end-of-pour boundary before issuing the authored tool request.
  // Otherwise the previous60Hz sample still contains a small residual load.
  if (time === 10) {
    motion = backhoeMotion(0.52, cut, cut);
    poseBackhoeContact(
      rig,
      new Vector3(motion.contact.x, motion.contact.y, motion.contact.z),
      motion.curl
    );
    soil.update(motion, 0.5, cut);
    controller.receiptPending = false;
    rig.root.metadata = { ...rig.root.metadata, bucketLoad: 0 };
  }
  const request = time >= 10 && time < 17.2 ? 'drill' : 'bucket';
  const travel = time >= 21.4;
  const working = controller.update(request, travel, true, 1, time, dt);
  if (time < 10 && working) {
    const cycle = time / 5 + 0.52,
      phase = cycle % 1;
    const next = reversed ? { start: cut.end, end: cut.start } : cut;
    if (cycle >= 1) controller.acceptReceipt('fixture-cut-' + Math.floor(cycle), 0.5);
    motion = backhoeMotion(phase, next, cycle >= 1 ? next : undefined);
    poseBackhoeContact(
      rig,
      new Vector3(motion.contact.x, motion.contact.y, motion.contact.z),
      motion.curl
    );
    soil.update(motion, cycle >= 1 ? 0.5 : 0, cycle >= 1 ? next : undefined);
    if (['return', 'lower', 'cut'].includes(motion.stage)) controller.receiptPending = false;
    rig.root.metadata = { ...rig.root.metadata, bucketLoad: cycle >= 1 ? motion.load : 0 };
  } else {
    if (controller.active === 'bucket' && controller.motion)
      soil.update(controller.motion, controller.receiptVolume);
    else soil.clear();
    if (working && controller.active === 'drill') {
      const authored = oreAt(time);
      updateOreRig(drive, authored.site, authored.unit, authored.deposit, dt);
      drive.rotation.y += dt * 5;
    }
    if (controller.active === 'bucket' && time >= 20.2 && time < 21.4) {
      const deployed = controller.stage === 'deploying' ? controller.deployment : 1;
      poseBackhoeContact(
        rig,
        Vector3.Lerp(
          TERR_C_TRAVEL_CONTACT,
          new Vector3(cut.start.x, cut.start.y, cut.start.z),
          deployed
        ),
        1 - deployed
      );
    }
  }
  tracks.update();
  hopper.update(unitAt(time), dt, true);
}
function measure() {
  root.computeWorldMatrix(true);
  rig.bucket.computeWorldMatrix(true);
  const matrix = bucketMesh.computeWorldMatrix(true);
  const teeth = toothVertices.map((v) => Vector3.TransformCoordinates(v, matrix));
  const centroid = teeth.reduce((sum, p) => sum.add(p), Vector3.Zero()).scale(1 / teeth.length);
  const heel = Vector3.TransformCoordinates(new Vector3(0, -0.4, 0.45), matrix);
  const pivot = rig.root.getAbsolutePosition();
  const inward = pivot.subtract(centroid);
  inward.y = 0;
  inward.normalize();
  const mouth = Vector3.TransformNormal(new Vector3(0, 0, -1), matrix);
  mouth.y = 0;
  mouth.normalize();
  toothMarker.position.copyFrom(centroid);
  heelMarker.position.copyFrom(heel);
  const time = tick / hz;
  const result = {
    timeSeconds: time,
    story: time < 10 ? motion.stage : controller.stage,
    bucketStage: time < 10 ? motion.stage : null,
    tool: rig.root.metadata,
    root: { position: root.position.asArray(), yaw: root.rotation.y },
    joints: {
      turntableYaw: rig.root.rotation.y,
      boomPitch: rig.boom.rotation.x,
      stickPitch: rig.stick.rotation.x,
      bucketPitch: rig.bucket.rotation.x,
    },
    teeth: {
      vertexCount: teeth.length,
      centroid: centroid.asArray(),
      minimumY: Math.min(...teeth.map((v) => v.y)),
      pivotDistanceXZ: Math.hypot(centroid.x - pivot.x, centroid.z - pivot.z),
      pivotWorld: pivot.asArray(),
      mouthForwardWorld: mouth.asArray(),
      mouthTowardPivot: Vector3.Dot(mouth, inward),
    },
    bucket: {
      heel: heel.asArray(),
      steelMinimumY: Math.min(...allSteel.map((v) => Vector3.TransformCoordinates(v, matrix).y)),
      curl: motion.curl,
      load: time < 10 ? motion.load : 0,
    },
    oreRig: {
      assembled: !!scene.getTransformNodeByName('motion_probe_ore_bearing'),
      cutter: drive.computeWorldMatrix(true).getTranslation().asArray(),
      crawler: crawlerNode.position.asArray(),
      chuck: scene.getTransformNodeByName('motion_probe_chuck')?.position.asArray(),
      enabled: drive.isEnabled(),
      parent: drive.parent?.name,
    },
    hopper: root.metadata?.terrCHopper ?? null,
    tracks: { ...trackMesh.metadata },
    receiver: root.metadata?.terrCHopper?.receiverWorld,
  };
  phaseLabel.textContent = `${playing ? 'CONTINUOUS' : 'SAMPLED'} · ${time.toFixed(3)} s · ${result.story} · ${controller.active} · yaw ${((yaw * 180) / Math.PI).toFixed(0)}°`;
  return result;
}
function seek(
  seconds: number,
  options: { yawDegrees?: number; diagnostics?: boolean; reversed?: boolean; paused?: boolean } = {}
) {
  if (options.diagnostics !== undefined) diagnostic = options.diagnostics;
  const nextYaw = ((options.yawDegrees ?? (yaw * 180) / Math.PI) * Math.PI) / 180;
  const nextReversed = options.reversed ?? reversed;
  const wanted = Math.max(0, Math.min(Math.round(seconds * hz), Math.round(duration * hz)));
  if (nextYaw !== yaw || nextReversed !== reversed || wanted < tick) {
    yaw = nextYaw;
    reversed = nextReversed;
    reset();
  }
  while (tick < wanted) {
    tick++;
    step(tick / hz, 1 / hz);
  }
  diagnostics.setEnabled(diagnostic);
  diagnosticLabel.style.display = diagnostic ? 'block' : 'none';
  if (options.paused) {
    soil.pause();
    hopper.update(unitAt(tick / hz), 0, false);
  }
  const reading = measure();
  return { ...reading, diagnostics: diagnostic, reversed, paused: !!options.paused };
}
function render() {
  (engine as unknown as { _drawCalls: { fetchNewFrame(): void } })._drawCalls.fetchNewFrame();
  const started = performance.now();
  scene.render();
  return {
    cpuRenderMs: performance.now() - started,
    drawCalls: (engine as unknown as { _drawCalls: { current: number } })._drawCalls.current,
  };
}
const lab = {
  scene,
  root,
  rig,
  drive,
  cameras: [side, threeQuarter],
  duration,
  contract: {
    mode: 'synthetic rig and explicitly authored receipt timeline',
    cycleSeconds: 5,
    cut,
    initialHopper: 4,
    acceptedCutsAt: [2.4, 7.4],
    deliveredAt: [5, 10],
    toolTimeline: {
      drillRequested: 10,
      drillReady: 13.6,
      bucketRequested: 17.2,
      bucketReady: 20.8,
      travelRequested: 21.4,
      travelStarts: 25,
      travelEnds: 28,
    },
    unload: { start: 28, seconds: 3, amount: 6 },
    toothRegion: 'Actual bucket batch fixed vertices: local y<-0.64,z<-0.5',
    views:
      'Same scene and exact timeline. Left omits prepared terrain for a declared cutaway; right retains terrain. No separate takes.',
    limits:
      'Static prepared recess; no colony, digging-credit, paid progression, paid drill-depth or physical-device performance claim',
  },
  pose(seconds: number, options = {}) {
    playing = false;
    const reading = seek(seconds, options);
    return { ...reading, render: render() };
  },
  async ready() {
    if ((engine as unknown as { _gl: WebGLRenderingContext })._gl.isContextLost())
      throw Error('Mechanical fixture lost its WebGL context');
    await scene.whenReadyAsync();
    render();
    await scene.whenReadyAsync();
    for (let frame = 0; frame < 2; frame++) {
      await new Promise(requestAnimationFrame);
      render();
    }
    const pixel = await engine.readPixels(2, 2, 1, 1);
    if (
      !pixel ||
      Array.from(new Uint8Array(pixel.buffer, pixel.byteOffset, 3)).every((v) => v > 245)
    )
      throw Error('Mechanical fixture WebGL buffer is blank white');
    return true;
  },
  play(seconds = duration) {
    if (playing) throw Error('A continuous fixture playback is already running');
    if (seconds <= 0 || seconds > duration)
      throw Error('Fixture playback exceeds the declared 31.4 seconds');
    seek(0, { yawDegrees: 0, reversed: false, diagnostics: false });
    samples = [];
    lastSample = -1;
    playDuration = seconds;
    playStart = performance.now();
    playing = true;
    return new Promise((resolve) => {
      resolvePlay = resolve;
    });
  },
  stop() {
    playing = false;
    resolvePlay?.({ stopped: true, samples });
    resolvePlay = undefined;
    return measure();
  },
  stats() {
    const meshes = root.getChildMeshes();
    return {
      objects: meshes.length,
      vertices: meshes.reduce((sum, m) => sum + m.getTotalVertices(), 0),
      uniqueSourceGeometries: new Set(
        meshes.map((m) =>
          m instanceof InstancedMesh ? m.sourceMesh.geometry : (m as Mesh).geometry
        )
      ).size,
      renderer: engine.getGlInfo(),
      viewport: engine.getRenderWidth() + 'x' + engine.getRenderHeight(),
      scope:
        'Isolated dual-view mechanical fixture, not a colony benchmark or physical device measurement',
    };
  },
};
reset();
seek(0);
engine.runRenderLoop(() => {
  if (playing) {
    const elapsed = Math.min(playDuration, (performance.now() - playStart) / 1000);
    const reading = seek(elapsed);
    const sample = Math.floor(tick / 6); //10 Hz observation cap;60 Hz pose evaluation.
    if (sample !== lastSample) {
      samples.push(reading);
      lastSample = sample;
    }
    if (elapsed >= playDuration) {
      playing = false;
      resolvePlay?.({ seconds: tick / hz, samples, observationsHz: 10 });
      resolvePlay = undefined;
    }
  }
  render();
});
window.addEventListener('resize', () => engine.resize());
(window as unknown as { terrCMotionLab: unknown }).terrCMotionLab = lab;
