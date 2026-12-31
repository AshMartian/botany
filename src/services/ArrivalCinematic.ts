import {
  Color3,
  Color4,
  DirectionalLight,
  DynamicTexture,
  Engine,
  FreeCamera,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  Quaternion,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { createStarship } from '@/models/starship/StarshipModel';
import { createSaturnV } from '@/models/starship/SaturnVModel';
import {
  ARRIVAL_DURATION,
  arrivalEase,
  arrivalPhaseAt,
  arrivalProgress,
  transferPosition,
} from '@/models/starship/ArrivalTimeline';

export interface ArrivalCinematicOptions {
  onPhase?: (title: string, detail: string) => void;
  signal?: AbortSignal;
  segment?: 'launch' | 'entry';
}

function material(scene: Scene, name: string, color: string, emissive = false) {
  const m = new StandardMaterial('arrival-' + name, scene);
  m.diffuseColor = Color3.FromHexString(color);
  m.specularColor.set(0.12, 0.12, 0.12);
  if (emissive) {
    m.emissiveColor = m.diffuseColor;
    m.disableLighting = true;
  }
  return m;
}

function texture(scene: Scene, mars: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('Cinematic planet canvas unavailable');
  c.fillStyle = mars ? '#ad5935' : '#123f75';
  c.fillRect(0, 0, 1024, 512);
  if (mars) {
    for (let i = 0; i < 150; i++) {
      const x = (i * 733) % 1024,
        y = (i * 149) % 512,
        r = 4 + ((i * 17) % 48);
      c.beginPath();
      c.ellipse(x, y, r * 1.7, r, i, 0, Math.PI * 2);
      c.fillStyle = i % 3 ? '#985038' : '#c47b4b';
      c.fill();
    }
    c.strokeStyle = '#6c3e32';
    c.lineWidth = 7;
    c.beginPath();
    c.moveTo(320, 285);
    c.bezierCurveTo(430, 330, 540, 260, 690, 310);
    c.stroke();
  } else {
    // Original simplified continental silhouettes in an equirectangular projection.
    const continents = [
      [
        [70, 100],
        [145, 70],
        [238, 90],
        [260, 140],
        [224, 180],
        [184, 190],
        [160, 235],
        [115, 182],
      ],
      [
        [220, 234],
        [285, 252],
        [307, 306],
        [270, 392],
        [240, 434],
        [230, 350],
        [207, 285],
      ],
      [
        [440, 115],
        [510, 93],
        [585, 130],
        [620, 190],
        [572, 225],
        [550, 320],
        [502, 352],
        [467, 284],
        [460, 218],
        [422, 192],
      ],
      [
        [530, 100],
        [650, 75],
        [787, 91],
        [892, 141],
        [866, 207],
        [795, 210],
        [730, 267],
        [687, 210],
        [627, 197],
        [581, 149],
      ],
      [
        [792, 336],
        [868, 314],
        [911, 350],
        [875, 389],
        [811, 380],
      ],
      [
        [289, 47],
        [329, 34],
        [346, 66],
        [318, 104],
        [291, 87],
      ],
    ];
    for (const points of continents) {
      c.beginPath();
      points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      c.fillStyle = '#62826b';
      c.fill();
      c.strokeStyle = '#94a085';
      c.lineWidth = 2;
      c.stroke();
    }
    c.globalAlpha = 0.38;
    c.strokeStyle = '#eef6ff';
    c.lineWidth = 14;
    for (let i = 0; i < 13; i++) {
      c.beginPath();
      const x = (i * 239) % 1024,
        y = 80 + ((i * 79) % 350);
      c.ellipse(x, y, 45 + (i % 4) * 14, 11, -0.25, 0, Math.PI * 1.4);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  c.fillStyle = mars ? '#ead5be' : '#e8f1ed';
  c.fillRect(0, 0, 1024, mars ? 14 : 23);
  c.beginPath();
  c.moveTo(0, 481);
  for (let x = 0; x <= 1024; x += 32) c.lineTo(x, 477 + Math.sin(x / 27) * 7);
  c.lineTo(1024, 512);
  c.lineTo(0, 512);
  c.fill();
  const t = new DynamicTexture(
    mars ? 'arrival-mars-map' : 'arrival-earth-map',
    canvas,
    scene,
    true
  );
  t.update();
  return t;
}

function planet(scene: Scene, name: string, diameter: number, mars: boolean) {
  const root = new TransformNode('arrival-' + name, scene);
  const sphere = MeshBuilder.CreateSphere(name + '-globe', { diameter, segments: 64 }, scene);
  sphere.parent = root;
  const m = material(scene, name + '-surface', '#ffffff');
  m.diffuseTexture = texture(scene, mars);
  m.specularColor.set(mars ? 0.03 : 0.15, 0.1, 0.12);
  sphere.material = m;
  const air = MeshBuilder.CreateSphere(
    name + '-atmosphere',
    { diameter: diameter * 1.018, segments: 48 },
    scene
  );
  air.parent = root;
  air.material = material(scene, name + '-air', mars ? '#cc8260' : '#529ee8', true);
  (air.material as StandardMaterial).alpha = mars ? 0.07 : 0.13;
  air.isPickable = false;
  return root;
}

function addStars(scene: Scene) {
  const root = new TransformNode('arrival-stars', scene);
  const source = MeshBuilder.CreateSphere('arrival-star', { diameter: 3, segments: 4 }, scene);
  source.material = material(scene, 'starlight', '#cbd9eb', true);
  source.parent = root;
  source.isVisible = false;
  for (let i = 0; i < 210; i++) {
    const star = source.createInstance('arrival-star-' + i);
    const azimuth = i * 2.399963,
      elevation = Math.acos(1 - 2 * ((i + 0.5) / 210));
    star.position.set(
      2800 * Math.sin(elevation) * Math.cos(azimuth),
      2800 * Math.cos(elevation),
      2800 * Math.sin(elevation) * Math.sin(azimuth)
    );
    star.scaling.setAll(i % 11 === 0 ? 2 : 0.7);
    star.parent = root;
    star.isPickable = false;
  }
  return root;
}

function launchSite(scene: Scene) {
  const root = new TransformNode('arrival-launch-site', scene);
  const concrete = material(scene, 'concrete', '#777f7b');
  const grass = material(scene, 'cape-grass', '#536854');
  const steel = material(scene, 'tower-steel', '#697d82');
  const red = material(scene, 'tower-red', '#a34e3f');
  const ground = MeshBuilder.CreateGround('arrival-cape', { width: 5000, height: 5000 }, scene);
  ground.parent = root;
  ground.material = grass;
  const pad = MeshBuilder.CreateCylinder(
    'arrival-launch-pad',
    { diameter: 80, height: 3, tessellation: 48 },
    scene
  );
  pad.position.y = -0.5;
  pad.parent = root;
  pad.material = concrete;
  const sea = MeshBuilder.CreateGround('arrival-atlantic', { width: 9000, height: 5000 }, scene);
  sea.position.set(0, -2, 3000);
  sea.parent = root;
  sea.material = material(scene, 'ocean', '#285d76');
  const beam = (a: Vector3, b: Vector3, width: number, color: StandardMaterial) => {
    const mesh = MeshBuilder.CreateCylinder(
      'arrival-tower-beam',
      { diameter: width, height: Vector3.Distance(a, b), tessellation: 5 },
      scene
    );
    mesh.position = a.add(b).scale(0.5);
    mesh.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
      Vector3.Up(),
      b.subtract(a).normalize(),
      new Quaternion()
    );
    mesh.parent = root;
    mesh.material = color;
  };
  for (const x of [15, 27])
    for (const z of [-8, 4]) beam(new Vector3(x, 0, z), new Vector3(x, 115, z), 1.2, steel);
  for (let y = 5; y < 115; y += 11) {
    for (const z of [-8, 4]) {
      beam(new Vector3(15, y, z), new Vector3(27, y + 11, z), 0.55, red);
      beam(new Vector3(27, y, z), new Vector3(15, y + 11, z), 0.55, steel);
    }
    beam(new Vector3(15, y, -8), new Vector3(27, y, -8), 0.8, steel);
    if (y > 30) beam(new Vector3(15, y, -2), new Vector3(5, y, -2), 0.8, steel);
  }
  return root;
}

/**
 * Owns only its temporary scene and render callback. Abort resolves just like natural completion.
 * The caller retains the gameplay render callback and controls the accessible skip overlay.
 */
export async function playArrivalCinematic(
  engine: Engine,
  options: ArrivalCinematicOptions = {}
): Promise<void> {
  if (options.signal?.aborted || engine.isDisposed) return;
  const scene = new Scene(engine);
  let render: (() => void) | undefined;
  let cleanup: (() => void) | undefined;
  try {
    scene.clearColor = new Color4(0.33, 0.54, 0.69, 1);
    scene.autoClear = true;
    scene.skipPointerMovePicking = true;
    const camera = new FreeCamera('arrival-camera', new Vector3(155, 82, -205), scene);
    camera.minZ = 0.1;
    camera.maxZ = 18000;
    camera.fov = 0.72;
    const ambient = new HemisphericLight('arrival-fill', new Vector3(0, 1, -0.5), scene);
    ambient.intensity = 0.75;
    ambient.groundColor = new Color3(0.18, 0.14, 0.12);
    const sun = new DirectionalLight('arrival-sun', new Vector3(-0.6, -0.4, 0.7), scene);
    sun.intensity = 2;
    const stars = addStars(scene);
    stars.setEnabled(false);
    const site = launchSite(scene);
    const rocket = createSaturnV(scene);
    const ship = createStarship(scene);
    ship.root.parent = rocket.shipMount;
    const earth = planet(scene, 'earth', 2500, false);
    earth.position.set(0, -1450, 1100);
    earth.rotation.y = -0.8;
    earth.setEnabled(false);
    const transfer = new TransformNode('arrival-transfer-diagram', scene);
    transfer.setEnabled(false);
    const mapEarth = planet(scene, 'transfer-earth', 24, false);
    mapEarth.parent = transfer;
    mapEarth.position.x = -80;
    const mapMars = planet(scene, 'transfer-mars', 18, true);
    mapMars.parent = transfer;
    mapMars.position.x = 80;
    const path = Array.from({ length: 101 }, (_, i) => {
      const p = transferPosition(i / 100);
      return new Vector3(p.x, p.y, p.z);
    });
    const orbit = MeshBuilder.CreateLines('arrival-transfer-path', { points: path }, scene);
    orbit.parent = transfer;
    orbit.color = Color3.FromHexString('#73d3d7');
    const entryMars = planet(scene, 'entry-mars', 2100, true);
    entryMars.position.set(0, -1080, 500);
    entryMars.rotation.y = 1.3;
    entryMars.setEnabled(false);
    const glowMaterial = material(scene, 'entry-plasma', '#ff8a42', true);
    glowMaterial.alpha = 0.32;
    const plasma = MeshBuilder.CreateSphere(
      'arrival-entry-plasma',
      { diameter: 1, segments: 24 },
      scene
    );
    plasma.scaling.set(6, 12, 3.5);
    plasma.material = glowMaterial;
    plasma.parent = ship.root;
    plasma.position.y = 4;
    plasma.setEnabled(false);
    const streaks = new TransformNode('arrival-entry-streaks', scene);
    streaks.parent = ship.root;
    const streakMaterial = material(scene, 'entry-streak', '#ffbc70', true);
    streakMaterial.alpha = 0.65;
    for (let i = 0; i < 7; i++) {
      const streak = MeshBuilder.CreateCylinder(
        'arrival-entry-streak-' + i,
        { height: 6 + (i % 3) * 2, diameterBottom: 0.01, diameterTop: 0.08, tessellation: 5 },
        scene
      );
      streak.parent = streaks;
      streak.material = streakMaterial;
      streak.position.set((i - 3) * 0.36, -0.8 - (i % 3), -1.25);
      streak.rotation.z = (i - 3) * 0.035;
    }
    streaks.setEnabled(false);
    const clouds: Mesh[] = [];
    const smokeMaterial = material(scene, 'launch-vapor', '#e6e2ce');
    smokeMaterial.alpha = 0.7;
    for (let i = 0; i < 18; i++) {
      const puff = MeshBuilder.CreateSphere(
        'arrival-pad-vapor-' + i,
        { diameter: 1, segments: 10 },
        scene
      );
      puff.material = smokeMaterial;
      puff.parent = site;
      clouds.push(puff);
    }
    let previousTitle = '';
    let last = performance.now();
    let elapsed = options.segment === 'entry' ? 30 : 0;
    const endTime = options.segment === 'launch' ? 30 : ARRIVAL_DURATION;
    let detached = false;
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const finish = (error?: unknown) => {
        if (done) return;
        done = true;
        if (render) engine.stopRenderLoop(render);
        options.signal?.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else resolve();
      };
      const onAbort = () => finish();
      cleanup = onAbort;
      options.signal?.addEventListener('abort', onAbort, { once: true });
      render = () => {
        try {
          if (done) return;
          const now = performance.now();
          // Tab suspension does not skip mission shots. No simulation clock is changed.
          if (document.visibilityState !== 'hidden')
            elapsed += Math.min(0.25, Math.max(0, (now - last) / 1000));
          last = now;
          const t = elapsed;
          if (t >= endTime || engine.isDisposed) {
            finish();
            return;
          }
          const phase = arrivalPhaseAt(t);
          if (phase.title !== previousTitle) {
            previousTitle = phase.title;
            options.onPhase?.(phase.title, phase.detail);
          }
          if (t >= endTime || engine.isDisposed) {
            finish();
            return;
          }
          const orbital = t >= 9;
          stars.setEnabled(orbital);
          site.setEnabled(t < 9);
          earth.setEnabled(t >= 9 && t < 22);
          transfer.setEnabled(t >= 22 && t < 30);
          entryMars.setEnabled(t >= 30);
          rocket.root.setEnabled(t < 22);
          const dark = arrivalEase(arrivalProgress(t, 5, 10));
          scene.clearColor.set(
            0.33 * (1 - dark) + 0.006 * dark,
            0.54 * (1 - dark) + 0.012 * dark,
            0.69 * (1 - dark) + 0.025 * dark,
            1
          );
          ambient.intensity = 0.75 - dark * 0.3;
          if (t < 18) {
            const rise = t < 9 ? Math.pow(arrivalProgress(t, 1, 9), 1.55) * 80 : 80 + (t - 9) * 26;
            rocket.root.position.set(t < 9 ? 0 : (t - 9) * 2.6, rise, 0);
            rocket.root.rotation.z = -arrivalProgress(t, 4, 18) * 0.42;
            rocket.setThrust(Math.min(1, t / 1.2), t < 9 ? 0 : t < 14 ? 1 : 2);
            for (let i = 0; i < 2; i++) {
              const time = Math.max(0, t - (i === 0 ? 9 : 14));
              rocket.stages[i].position.x = time * (i === 0 ? -4 : 6);
              rocket.stages[i].position.y = (i === 0 ? 0 : 43) - time * 12 - time * time * 1.3;
              rocket.stages[i].rotation.z = time * (i === 0 ? 0.07 : -0.12);
            }
            const focus = rocket.root.position.add(new Vector3(0, t < 9 ? 52 : 78, 0));
            const p = arrivalEase(arrivalProgress(t, 0, 9));
            camera.position.copyFrom(focus.add(new Vector3(155 - p * 40, 30, -205 + p * 45)));
            camera.setTarget(focus);
            clouds.forEach((puff, i) => {
              const spread = Math.max(0, t - 0.5) * (2 + (i % 4));
              const angle = i * 2.399;
              puff.position.set(Math.cos(angle) * spread, 1 + (i % 3), Math.sin(angle) * spread);
              puff.scaling.set(8 + spread * 0.8, 3 + spread * 0.35, 8 + spread * 0.8);
            });
          } else {
            if (!detached) {
              ship.root.parent = null;
              ship.root.position.set(0, 0, 0);
              detached = true;
            }
            if (t < 22) {
              const p = arrivalProgress(t, 18, 22);
              rocket.root.position.set(
                -Math.sin(0.6) * 100 - p * 45,
                -Math.cos(0.6) * 100 - p * 35,
                p * 25
              );
              rocket.root.rotation.set(0, 0, -0.6);
              rocket.setThrust(0);
              ship.root.position.set(0, 0, 0);
              ship.root.rotation.set(0.15, -0.25, -0.65);
              ship.setThrust(0.2);
              camera.position.set(22 + p * 9, 9, -31);
              camera.setTarget(new Vector3(-5 * (1 - p), 3, 0));
              earth.position.set(-900, -1300, 1800);
            } else if (t < 30) {
              const p = arrivalProgress(t, 22, 30),
                pos = transferPosition(p);
              ship.root.position.set(pos.x, pos.y, pos.z);
              ship.root.scaling.setAll(1.1);
              const tangent = Math.atan2(46 * Math.PI * Math.cos(Math.PI * p), 130);
              ship.root.rotation.set(0, 0, tangent - Math.PI / 2);
              ship.setThrust(0);
              const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
              const distance = Math.max(215, 110 / (Math.tan(camera.fov / 2) * aspect));
              camera.position.set(0, 15 + distance * 0.1, -distance);
              camera.setTarget(new Vector3(0, 15, 0));
              mapEarth.rotation.y += 0.001;
              mapMars.rotation.y += 0.001;
            } else {
              ship.root.scaling.setAll(1);
              ship.root.position.set(0, 10 - arrivalProgress(t, 30, 40) * 12, 0);
              const upright = arrivalEase(arrivalProgress(t, 36, 39));
              ship.root.rotation.set((-Math.PI / 2) * (1 - upright), 0.35, 0);
              ship.setLanding(arrivalEase(arrivalProgress(t, 36, 40)));
              ship.setThrust(t > 37 ? 0.7 : 0);
              plasma.setEnabled(t < 36);
              streaks.setEnabled(t < 36);
              glowMaterial.alpha = 0.3 + Math.sin(t * 24) * 0.05;
              camera.position.set(24, -1 + upright * 13, -32);
              camera.setTarget(new Vector3(0, 3, 0));
              entryMars.position.x = -70 + (t - 30) * 6;
            }
          }
          scene.render();
        } catch (error) {
          finish(error);
        }
      };
      engine.runRenderLoop(render);
      if (options.signal?.aborted) finish();
    });
  } finally {
    cleanup?.();
    if (render) engine.stopRenderLoop(render);
    scene.dispose();
  }
}
