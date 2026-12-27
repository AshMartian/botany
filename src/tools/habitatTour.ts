import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  LoadAssetContainerAsync,
  MeshBuilder,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import { eclipse, resident } from '@/models/common/character/wardrobe.mjs';
import { actor } from '@/services/CrewActor';
import { makeOutfit } from '@/services/Outfit';
import { crewRoute, turn, rooms } from '@/services/CrewRoute';

const status = document.querySelector('#status') as HTMLElement;
async function tour() {
  const canvas = document.querySelector('canvas') as HTMLCanvasElement;
  for (const type of ['touchmove', 'mousedown', 'contextmenu'])
    canvas.addEventListener(type, (event) => event.preventDefault(), { passive: false });
  const engine = new Engine(canvas, true, { adaptToDeviceRatio: false });
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.79, 0.55, 0.43, 1);
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.028;
  scene.fogColor = new Color3(0.79, 0.55, 0.43);
  const ground = MeshBuilder.CreateGround(
    'Caldera',
    { width: 165, height: 165, subdivisions: 150 },
    scene
  );
  const positions = ground.getVerticesData(VertexBuffer.PositionKind);
  const indices = ground.getIndices();
  if (positions && indices) {
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i],
        z = positions[i + 2],
        r = Math.hypot(x, z);
      positions[i + 1] =
        Math.max(0, r - 8) *
        (0.14 +
          0.09 * Math.sin(0.21 * x + 0.24 * z) +
          0.05 * Math.cos(0.74 * z - 0.12 * x) +
          0.024 * Math.sin(2.3 * x + z));
    }
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    ground.setVerticesData(VertexBuffer.PositionKind, positions);
    ground.setVerticesData(VertexBuffer.NormalKind, normals);
  }
  const dust = new StandardMaterial('regolith', scene);
  dust.diffuseColor = Color3.FromHexString('#a45d48');
  dust.specularColor = Color3.Black();
  ground.material = dust;
  const dome = createProceduralBuilding('habitat_dome', 'Eos', scene);
  for (const [x, z] of [
    [-10, 6],
    [8, -10],
    [13, 9],
    [-8, -13],
  ]) {
    const prop = createProceduralBuilding('wind_turbine', 'External', scene);
    prop.position.set(x, 0, z);
  }
  const fill = new HemisphericLight('Sky', Vector3.Up(), scene);
  fill.intensity = 0.95;
  fill.groundColor = new Color3(0.45, 0.4, 0.49);
  const sun = new DirectionalLight('Sun', new Vector3(0.5, -1, 0.63), scene);
  sun.intensity = 1.65;
  sun.position.set(-4, 8, -5);
  sun.shadowMinZ = 0.2;
  sun.shadowMaxZ = 22;
  const shadows = new ShadowGenerator(canvas.clientWidth < 700 ? 512 : 1024, sun);
  shadows.useBlurExponentialShadowMap = canvas.clientWidth >= 700;
  shadows.blurKernel = 12;
  shadows.setDarkness(0.43);
  for (const m of dome.getChildMeshes()) if (m.metadata?.furniture) m.receiveShadows = true;
  const lens = new ArcRotateCamera('Tour', 0, 1.4, 2.8, new Vector3(0, 1, 0), scene);
  lens.minZ = 0.025;
  lens.maxZ = 145;
  lens.lowerRadiusLimit = 0.72;
  lens.upperRadiusLimit = 9;
  lens.panningSensibility = 0;
  lens.wheelPrecision = 85;
  lens.attachControl(canvas, false);
  const recipe = { ...resident('42', 0), ...eclipse };
  const file = await makeOutfit(recipe);
  const rig = await LoadAssetContainerAsync(new Uint8Array(await file.arrayBuffer()), scene, {
    pluginExtension: '.glb',
  });
  const crew = actor(scene, rig, 'Resident', true, recipe);
  for (const mesh of crew.root.getChildMeshes()) shadows.addShadowCaster(mesh, false);
  const stops = Array.from(document.querySelectorAll<HTMLButtonElement>('nav button'));
  const pause = document.querySelector('#pause') as HTMLButtonElement;
  const live = location.search.includes('shift');
  if (live) {
    const { shiftPreview } = await import('./shiftPreview');
    const { step, d, aside } = shiftPreview();
    document.getElementsByTagName('h1')[0].textContent = 'Eos · Shift watch';
    document.title = 'Eos shift preview · Terraform Together';
    const outfit = {
      ...resident('42', 1),
      ...eclipse,
      accent: '#e89c53',
      trim: '#e8b98b',
      shell: '#e5eced',
    };
    const second = await makeOutfit(outfit);
    const other = actor(
      scene,
      await LoadAssetContainerAsync(new Uint8Array(await second.arrayBuffer()), scene, {
        pluginExtension: '.glb',
      }),
      'Peer',
      true,
      outfit
    );
    for (const mesh of other.root.getChildMeshes()) shadows.addShadowCaster(mesh, false);
    const actors = [crew, other];
    let paused = false,
      partial = 0,
      view = 0,
      snap = true;
    const camera = (i: number) => {
      const portrait = canvas.clientWidth < canvas.clientHeight;
      lens.fov = portrait ? (i === 0 ? 1.7 : 1.37) : 1.06;
      view = i;
      const target = [
        new Vector3(0.9, 1.39, -0.39),
        new Vector3(-1.83, 1.42, 0.8),
        new Vector3(-1.09, 1.41, -1.48),
        new Vector3(-0.31, 1.48, 1.6),
        new Vector3(-0.94, 1.1, 7.5),
      ][i];
      const eye = [
        portrait ? new Vector3(-1.76, 2.37, 1.34) : new Vector3(-1.32, 2.23, 1.04),
        new Vector3(0.55, 1.85, -0.24),
        new Vector3(0.37, 1.82, 0.53),
        new Vector3(-1.18, 1.86, -1.04),
        new Vector3(2.9, 2.52, 9.82),
      ][i];
      lens.setTarget(target);
      lens.setPosition(eye);
    };
    const jump = (i: number) => {
      const seconds = [18, 114, 166, 4][i];
      const count = (288 + seconds - (d.clock % 288)) % 288;
      for (let k = 0; k < count; k++) step();
      partial = 0;
      snap = true;
      camera(i);
      stops.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
    };
    ['Work', 'Break', 'Rest', 'Airlock', 'Crew log', 'Solo tour'].forEach((name, i) => {
      stops[i].textContent = name;
      stops[i].onclick = () => {
        if (i < 4) {
          jump(i);
          aside.hidden = true;
        } else if (i === 4) aside.hidden = !aside.hidden;
        else location.href = location.pathname;
      };
    });
    aside.hidden = true;
    const replay = document.querySelector('#replay') as HTMLButtonElement;
    replay.textContent = '1×';
    let rate = 1;
    replay.onclick = () => {
      rate = rate === 1 ? 4 : 1;
      replay.textContent = rate + '×';
    };
    pause.onclick = () => {
      paused = !paused;
      scene.animationsEnabled = !paused;
      pause.textContent = paused ? 'Play' : 'Pause';
    };
    jump(0);
    scene.onBeforeRenderObservable.add(() => {
      const dt = paused ? 0 : Math.min(0.15, engine.getDeltaTime() / 1000) * rate;
      partial += dt;
      while (partial >= 1) {
        partial--;
        step();
        // Follow the next destination if the shift changes during continuous playback.
        const now = d.clock % 288;
        const cue: Record<number, number> = {
          0: 3,
          10: 0,
          40: 3,
          58: 0,
          88: 3,
          106: 1,
          136: 3,
          154: 2,
          185: 3,
          206: 2,
          235: 3,
          241: 4,
        };
        const next = cue[now] ?? -1;
        if (next !== -1 && next !== view) {
          camera(next);
          stops.forEach((b, j) => b.setAttribute('aria-pressed', String(next === j && j < 4)));
        }
      }
      actors.forEach((person, i) => {
        const r = d.residents[i];
        const route = crewRoute(d.clock + partial, r.bed, 0, true, '0123', r);
        person.root.position.set(route.x, 0.36 * route.floor, route.z);
        person.root.rotation.y = snap
          ? route.facing
          : turn(person.root.rotation.y, route.facing, dt);
        person.move(route.speed);
        person.pose?.(route.speed, route.removal, route);
      });
      snap = false;
    });
    engine.runRenderLoop(() => scene.render());
    window.addEventListener('resize', () => {
      engine.resize();
      camera(view);
    });
    return;
  }
  let stop = 0,
    time = 0,
    paused = false,
    snap = true;
  function select(n: number) {
    stop = n;
    time = 0;
    snap = true;
    stops.forEach((b, i) => b.setAttribute('aria-pressed', String(n === i)));
    status.textContent = 'Drag to orbit  ·  Scroll or pinch to zoom';
    const narrow = canvas.clientWidth / canvas.clientHeight < 0.88;
    const bay = rooms[Math.max(0, (stop - 1) % 4)];
    const a = (bay.angle * Math.PI) / 180;
    const offset = (n === 3 || n === 2 ? -1 : 1) * 1.8;
    const y = n >= 3 ? 1.16 : 1.41;
    lens.fov = narrow ? 1.06 : 0.86;
    if (n === 0) {
      lens.setTarget(new Vector3(-0.34, 1.57, 1.53));
      lens.setPosition(new Vector3(-1.18, 1.86, -1.04));
    } else if (n === 5) {
      lens.setTarget(new Vector3(0, 0.8, -0.33));
      lens.setPosition(new Vector3(0, 2.5, 2.4));
      lens.fov = 1.28;
    } else {
      lens.setTarget(new Vector3(Math.sin(a) * 1.7, y, Math.cos(a) * 1.7));
      lens.setPosition(
        new Vector3(
          offset * Math.cos(a) - 0.28 * Math.sin(a),
          1.68,
          -offset * Math.sin(a) - 0.28 * Math.cos(a)
        )
      );
    }
  }
  stops.forEach((button, i) => (button.onclick = () => select(i)));
  pause.onclick = () => {
    paused = !paused;
    scene.animationsEnabled = !paused;
    pause.textContent = paused ? 'Play' : 'Pause';
  };
  (document.querySelector('#replay') as HTMLButtonElement).onclick = () => {
    select(stop);
    if (paused) pause.click();
  };
  select(0);
  scene.onBeforeRenderObservable.add(() => {
    const dt = paused ? 0 : Math.min(0.1, engine.getDeltaTime() / 1000);
    time += dt;
    if (time > (stop === 0 ? 3.55 : 5.45)) select((stop + 1) % stops.length);
    const clock =
      stop === 0 ? 4 + time : stop === 5 ? 7 + time : 24 * ((5 - stop) % 4) + 8.32 + time;
    const route = crewRoute(clock, 0, 0, true);
    crew.root.position.set(route.x, 0.36 * route.floor, route.z);
    crew.root.rotation.y = snap ? route.facing : turn(crew.root.rotation.y, route.facing, dt);
    snap = false;
    crew.move(route.speed);
    crew.pose?.(route.speed, route.removal, route);
  });
  engine.runRenderLoop(() => scene.render());
  window.addEventListener('resize', () => {
    engine.resize();
    select(stop);
  });
}
tour().catch((error) => {
  status.textContent = String(error);
});
