import {
  Color3, Constants, DynamicTexture, FresnelParameters, MeshBuilder,
  PBRMaterial, type Scene, StandardMaterial, Texture, TransformNode, Vector3,
} from '@babylonjs/core';
import { ARRIVAL_ORBIT, ascentAt, earthOrbitAt, marsOrbitAt, transferAt, transferPosition,
  type ArrivalLocalPose } from '@/models/starship/ArrivalOrbit';
import { ARRIVAL_TIMES as t, arrivalFrameAt, arrivalProgress,
  type ArrivalFrame } from '@/models/starship/ArrivalTimeline';
import { CHART } from './ArrivalVehicle';

const tau = 2 * Math.PI;
const color = Color3.FromHexString;
const shellScale = { earth: 1.0045, mars: 1.0025 };
const dotRadius = 1.05;

function globe(scene: Scene, name: 'earth' | 'mars', high: boolean) {
  const earth = name === 'earth';
  const root = new TransformNode('arrival-' + name, scene);
  const sphere = MeshBuilder.CreateSphere(name + '-globe', { diameter: 2, segments: high ? 80 : 48 }, scene);
  sphere.parent = root;
  const surface = new PBRMaterial(name + '-map', scene);
  surface.metallic = 0;
  surface.roughness = earth ? 0.65 : 0.92;
  surface.albedoColor = color(earth ? '#246599' : '#ad6746').toLinearSpace();
  sphere.material = surface;
  // Don't bind an incomplete texture. A slow or missing map must never block playback.
  const map = new Texture('/resources/images/' + (earth
    ? 'earth/blue-marble-2048.png' : 'mars/mars_2k_color.jpg'), scene, false, false);
  map.uScale = -1;
  map.isBlocking = false;
  const bind = () => {
    if (scene.isDisposed) return;
    surface.albedoColor.set(1, 1, 1);
    surface.albedoTexture = map;
  };
  if (map.isReady()) bind();
  else map.onLoadObservable.addOnce(bind);

  const air = MeshBuilder.CreateSphere(name + '-limb', {
    diameter: 2 * shellScale[name], segments: high ? 80 : 48,
  }, scene);
  const haze = new StandardMaterial(name + '-haze', scene);
  haze.disableLighting = true;
  haze.fogEnabled = false;
  haze.emissiveColor = color(earth ? '#5088dc' : '#bf6a43');
  // Babylon adds the Fresnel opacity to alpha. Pair it with the opposite
  // emission curve so the glow peaks near the limb and vanishes head-on.
  const opacity = earth ? 0.78 : 0.46;
  haze.opacityFresnelParameters = new FresnelParameters({
    leftColor: Color3.Black(), rightColor: new Color3(opacity, opacity, opacity), power: 0.5,
  });
  haze.emissiveFresnelParameters = new FresnelParameters({
    leftColor: Color3.White(), rightColor: Color3.Black(), power: 0.5,
  });
  haze.alphaMode = Constants.ALPHA_ADD;
  haze.alpha = 0.02;
  air.parent = root;
  air.material = haze;
  root.setEnabled(false);
  return { root, sphere };
}

function orbitLine(parent: TransformNode, name: string, points: Vector3[], ink: string, dashed = false) {
  const scene = parent.getScene();
  const line = dashed
    ? MeshBuilder.CreateLineSystem(name, {
      lines: Array.from({ length: Math.floor(points.length / 4) }, (_, i) => points.slice(i * 4, i * 4 + 3)),
    }, scene)
    : MeshBuilder.CreateLines(name, { points }, scene);
  line.color = color(ink);
  line.parent = parent;
  return line;
}

function circle(radius: number) {
  return Array.from({ length: 193 }, (_, i) =>
    new Vector3(radius * Math.cos(tau * i / 192), radius * Math.sin(tau * i / 192), 0));
}

function label(parent: TransformNode, name: string, tint: string) {
  const scene = parent.getScene();
  const texture = new DynamicTexture('label-' + name, { width: 512, height: 96 }, scene, true);
  texture.hasAlpha = true;
  texture.drawText(name, null, 68, 'bold 60px sans-serif', tint, 'transparent', true);
  const paint = new StandardMaterial('label-' + name, scene);
  paint.disableLighting = true;
  paint.emissiveTexture = texture;
  paint.opacityTexture = texture;
  const plane = MeshBuilder.CreatePlane('label-' + name, { width: 80, height: 15 }, scene);
  plane.material = paint;
  plane.parent = parent;
  return plane;
}

function ellipse(deorbit: boolean) {
  const start = ARRIVAL_ORBIT.capturePeriodS / 2;
  const axis = marsOrbitAt(0).ship;
  return Array.from({ length: 161 }, (_, i) => {
    const seconds = deorbit ? start + ARRIVAL_ORBIT.toEntryTimeS * i / 160 : start * i / 80;
    // Reflect the outbound arc about the line of apsides for the bound, pre-survey ellipse.
    if (!deorbit && seconds > start) {
      const p = marsOrbitAt(2 * start - seconds).ship;
      const d = 2 * (p.x * axis.x + p.y * axis.y) / (axis.x ** 2 + axis.y ** 2);
      return new Vector3(axis.x * d - p.x, axis.y * d - p.y, 0);
    }
    const p = marsOrbitAt(seconds).ship;
    return new Vector3(p.x, p.y, 0);
  });
}

/** Same two textured globes serve the local shots and the north-up solar chart. */
export function createArrivalCharts(scene: Scene, high: boolean) {
  const earth = globe(scene, 'earth', high), mars = globe(scene, 'mars', high);
  const { au } = CHART;
  const solar = new TransformNode('arrival-transfer-diagram', scene);
  const intercept = transferAt(1).intercept.x * au;
  // The diagram looks along +Z. Keep all path ink behind the enlarged
  // discs, with the craft, target reticle and captions in front.
  const chartDepth = 28;
  orbitLine(solar, 'Earth orbit', circle(au), '#395066').position.z = chartDepth;
  orbitLine(solar, 'Mars orbit', circle(-intercept), '#665047').position.z = chartDepth;
  const path = Array.from({ length: 241 }, (_, i) => {
    const p = transferPosition(i / 240);
    return new Vector3(p.x * au, p.y * au, chartDepth);
  });
  orbitLine(solar, 'Future trajectory', path, '#8aa0b1', true);
  const route = MeshBuilder.CreateTube('Flown trajectory', { path, radius: 0.73, tessellation: 6 }, scene);
  const paint = new StandardMaterial('Flown trajectory', scene);
  paint.disableLighting = true;
  paint.emissiveColor = color('#77ebe4');
  route.material = paint;
  route.parent = solar;
  const indices = route.getTotalIndices();
  const target = orbitLine(solar, 'Mars intercept', circle(14), '#ffbf87');
  target.position.set(intercept, 0, -3);
  const sun = MeshBuilder.CreateSphere('Sun', { diameter: 24 }, scene);
  sun.parent = solar;
  const light = new StandardMaterial('Sun', scene);
  light.disableLighting = true;
  light.emissiveColor = color('#ffdc91');
  sun.material = light;
  // On this north-up transfer Earth stays below the ship and Mars above it.
  // Keep the AU point in front of the hardware at rendezvous and shift only
  // the oversized globe away from the track. Its leader ends behind the disc.
  function planetMarker(name: string, tint: string, offset: number, radius: number) {
    const dot = MeshBuilder.CreateDisc(name + ' position', { radius: 2.25, tessellation: 20 }, scene);
    const ink = new StandardMaterial(name + ' position', scene);
    ink.disableLighting = true;
    ink.emissiveColor = color(tint);
    dot.material = ink;
    dot.parent = solar;
    const markerDepth = -25;
    const leader = orbitLine(dot, name + ' leader', [Vector3.Zero(), new Vector3(0, offset, 0)], tint);
    leader.position.z = chartDepth - 2 - markerDepth;
    const text = label(solar, name, tint);
    return (body: typeof earth, pos: { x: number; y: number }, fontScale: number) => {
      const x = au * pos.x, y = au * pos.y;
      dot.position.set(x, y, markerDepth);
      place(body, new Vector3(x, y + offset, radius + 1), radius, 0);
      text.scaling.setAll(fontScale);
      text.position.set(x, y + offset + Math.sign(offset) * (radius + 2 + 7 * fontScale), -21);
    };
  }
  const markEarth = planetMarker('Earth', '#a9dafe', -30, 11.5);
  const markMars = planetMarker('Mars', '#ffc69c', 30, 9);
  const targetLabel = label(solar, 'Intercept', '#ffc69c');
  const parking = orbitLine(earth.root, 'Parking orbit',
    circle(1 + ARRIVAL_ORBIT.parkingAltitudeM / ARRIVAL_ORBIT.earthRadiusM), '#78c4df');
  const captured = orbitLine(mars.root, 'Capture orbit', ellipse(false), '#d6b494');
  const descending = orbitLine(mars.root, 'Entry corridor', ellipse(true), '#89e3e7', true);
  // Use the same mission clock and SI conics as the orbit marker. The bright
  // trail advances through equal *time* samples, never equal angle samples.
  const mission = (time: number) => arrivalFrameAt(time).missionSeconds;
  const insertion = mission(t.parking);
  const injection = mission((t.tmi + t.escape) / 2);
  const capture = mission((t.insertion + t.captured) / 2);
  function trace(name: string, body: typeof earth, start: number, end: number,
    sample: (time: number) => ArrivalLocalPose, radius: number) {
    const root = new TransformNode(name, scene);
    root.parent = body.root;
    const points = Array.from({ length: 97 }, (_, i) => {
      const { ship } = sample(start + (end - start) * i / 96);
      return new Vector3(ship.x, ship.y, -0.03);
    });
    orbitLine(root, name + ' forecast', points, '#d6b494', true);
    const path = MeshBuilder.CreateTube(name + ' flown', { path: points, radius, tessellation: 6 }, scene);
    path.material = paint;
    path.parent = root;
    const stride = path.getTotalIndices() / 96;
    return (seconds?: number) => {
      root.setEnabled(seconds !== undefined);
      if (seconds === undefined) return;
      const count = Math.floor(arrivalProgress(seconds, start, end) * 96);
      path.setEnabled(count > 0);
      path.subMeshes[0].indexCount = count * stride;
    };
  }
  const traces = {
    ascent: trace('Ascent', earth, 0, insertion, (s) => ascentAt(s, insertion, injection), 0.0013),
    outbound: trace('Escape', earth, injection, mission(t.departure),
      (s) => earthOrbitAt(s, injection), 0.0075),
    inbound: trace('Approach', mars, mission(t.approach), capture,
      (s) => marsOrbitAt(s - capture), 0.008),
  };
  const dot = MeshBuilder.CreateDisc('Orbit position', { radius: dotRadius, tessellation: 20 }, scene);
  dot.material = paint;
  const pointer = orbitLine(dot, 'Craft pointer', [Vector3.Zero(), Vector3.Right()], '#77ebe4');
  const heading = orbitLine(dot, 'Velocity heading', [
    Vector3.Right(), new Vector3(4.5, 0, 0), new Vector3(3.2, 0.92, 0),
    new Vector3(4.5, 0, 0), new Vector3(3.2, -0.92, 0),
  ], '#77ebe4');
  function reset() {
    dot.setEnabled(false);
    for (const hide of Object.values(traces)) hide();
    earth.root.setEnabled(false);
    mars.root.setEnabled(false);
    solar.setEnabled(false);
    for (const line of [parking, captured, descending]) line.setEnabled(false);
  }
  function place(body: typeof earth, centre: Vector3, radius: number, spin: number) {
    body.root.setEnabled(true);
    body.root.position.copyFrom(centre);
    body.root.scaling.setAll(radius);
    body.sphere.rotation.set(-0.21, spin + (body === earth ? 0.47 : -0.7), -0.28);
  }
  function local(frame: ArrivalFrame) {
    const orbit = frame.local!;
    const isEarth = orbit.body === 'earth';
    place(isEarth ? earth : mars, Vector3.Zero(), CHART[orbit.body], orbit.spinRad);
    const radius = CHART[orbit.body];
    dot.setEnabled(true);
    dot.position.set(orbit.ship.x * radius, orbit.ship.y * radius, -2);
    dot.rotation.z = Math.atan2(orbit.ship.y, orbit.ship.x);
    const id = frame.phase.id;
    const tracing = id === 'ascent' || id === 'outbound' || id === 'inbound';
    pointer.setEnabled(!tracing);
    heading.setEnabled(tracing);
    if (tracing) {
      dot.scaling.setAll(id === 'ascent' ? 0.44 : id === 'outbound' ? 2.45 : 1.3);
      dot.position.z = -5;
      dot.rotation.z = orbit.headingRad;
      traces[id](frame.missionSeconds);
      parking.setEnabled(id === 'outbound');
      return;
    }
    // Make the true position conspicuous on small displays, shrinking only
    // at atmospheric entry to avoid touching the limb. Keep the anchor fixed.
    const gap = Math.hypot(dot.position.x, dot.position.y) - radius * shellScale[orbit.body];
    dot.scaling.setAll(Math.min(2, (gap - 0.1) / dotRadius));
    pointer.scaling.x = CHART.pointer[orbit.body] / dot.scaling.x;
    parking.setEnabled(isEarth);
    captured.setEnabled(!isEarth);
    descending.setEnabled(frame.phase.id === 'deorbit');
  }
  function transfer({ transfer: p }: ArrivalFrame, fontScale: number) {
    solar.setEnabled(true);
    // Keep a consistent near face as each planet icon moves. Daily rotation
    // at 16 days/s would alias severely on a phone.
    markEarth(earth, p.earth, fontScale);
    markMars(mars, p.mars, fontScale);
    const travelled = Math.floor(p.progress * 240);
    route.setEnabled(travelled > 0);
    route.subMeshes[0].indexCount = Math.round(indices * travelled / 240);
    targetLabel.scaling.setAll(fontScale);
    targetLabel.position.set(intercept + 6, -17 - 7 * fontScale, -21);
  }
  return { reset, earth, mars, place, local, transfer };
}
