import {
  Camera, Color3, Color4, CubeTexture, DirectionalLight, type Engine, FreeCamera,
  HemisphericLight, Scene, ShadowGenerator, Vector3,
} from '@babylonjs/core';
import { QUALITY_PRESETS, type QualityLevel } from '@/models/performance/QualityProfiles';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { ARRIVAL_TIMES as t, arrivalFrameAt } from '@/models/starship/ArrivalTimeline';
import { createArrivalSky, createEntryWake, createLaunchSite } from './ArrivalAtmosphere';
import { createArrivalCharts } from './ArrivalCharts';
import { createArrivalVehicle, padRise, SHOTS, smooth } from './ArrivalVehicle';

export interface ArrivalCinematicOptions {
  onPhase?: (title: string, detail: string) => void;
  signal?: AbortSignal;
  segment?: 'launch' | 'entry';
  quality?: QualityLevel;
}

/** Creates a seekable film set in a dedicated scene. The owner renders and disposes that scene. */
export function createArrivalStage(scene: Scene, quality: QualityLevel = 'low') {
  const engine = scene.getEngine();
  const high = quality === 'high';
  scene.clearColor = new Color4(0.01, 0.02, 0.05, 1);
  scene.skipPointerMovePicking = true;
  scene.fogMode = Scene.FOGMODE_LINEAR;
  setSurfaceQuality(scene, quality);
  const env = CubeTexture.CreateFromPrefilteredData('/resources/graphics/textures/environment.env', scene);
  env.gammaSpace = false;
  const enableReflection = () => {
    if (!scene.isDisposed) scene.environmentTexture = env;
  };
  if (env.isReady()) enableReflection();
  else env.onLoadObservable.addOnce(enableReflection);

  const camera = new FreeCamera('arrival-camera', new Vector3(0, 0, -180), scene);
  camera.minZ = 0.4;
  camera.maxZ = 8000;
  camera.fov = 0.68;
  scene.activeCamera = camera;
  const vehicle = createArrivalVehicle(scene);
  const ambient = new HemisphericLight('arrival-fill', new Vector3(0, 1, -0.5), scene);
  ambient.groundColor = new Color3(0.22, 0.17, 0.16);
  const sun = new DirectionalLight('arrival-sun', new Vector3(-0.83, -0.8, 0.65).normalize(), scene);
  sun.intensity = 2.62;
  sun.diffuse.set(1, 0.95, 0.88);
  sun.shadowMinZ = 1;
  sun.shadowMaxZ = 361;
  let shadows: ShadowGenerator | undefined;
  if (QUALITY_PRESETS[quality].shadows) {
    shadows = new ShadowGenerator(high ? 1536 : 768, sun);
    shadows.usePercentageCloserFiltering = true;
    shadows.bias = 0.00014;
    shadows.normalBias = 0.018;
    for (const mesh of vehicle.rocket.root.getChildMeshes()) {
      if (mesh.metadata?.exhaust) continue;
      mesh.receiveShadows = true;
      shadows.addShadowCaster(mesh, false);
    }
  } else scene.shadowsEnabled = false;

  const site = createLaunchSite(scene, shadows);
  const charts = createArrivalCharts(scene, high);
  const wake = createEntryWake(scene, vehicle.ship.root);
  const sky = createArrivalSky(scene, camera);
  const focus = Vector3.Zero();

  function show(seconds: number, segment: 'launch' | 'entry') {
    const start = segment === 'launch' ? 0 : t.survey;
    const end = segment === 'launch' ? t.survey : t.end;
    const time = Math.min(end, Math.max(start, Number.isFinite(seconds) ? seconds : start));
    const frame = arrivalFrameAt(time, segment);
    const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
    const daylight = 1 - smooth(time, 4.5, 9.8) + smooth(time, t.entry, t.landing);
    scene.environmentIntensity = 0.15 + 0.25 * daylight;
    ambient.intensity = 0.31 + 0.3 * daylight;
    const dust = smooth(time, t.entry + 0.6, t.end);
    const launch = time < SHOTS.ascent;
    if (launch) scene.fogColor.set(0.8, 0.84, 0.87);
    else scene.fogColor.set(0.73, 0.48, 0.37);
    scene.fogStart = launch ? 340 : 2500 * (1 - dust) ** 3 + 32;
    scene.fogEnd = launch ? 1250 : 3300 * (1 - dust) ** 2 + 410;
    vehicle.pose(time, frame);
    site(time);
    wake(time);
    charts.reset();

    let height = 1;
    function track(x: number, y: number, vertical: number, horizontal: number, side: number, lift: number) {
      height = Math.max(vertical, horizontal / aspect);
      camera.mode = Camera.PERSPECTIVE_CAMERA;
      const distance = height / (2 * Math.tan(camera.fov / 2));
      focus.set(x, y, 0);
      camera.position.set(side, lift, -1).normalize().scaleInPlace(distance).addInPlace(focus);
      camera.setTarget(focus);
    }
    function chart(x: number, y: number, vertical: number, horizontal: number) {
      height = Math.max(vertical, horizontal / aspect);
      camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
      camera.orthoTop = height / 2;
      camera.orthoBottom = -height / 2;
      camera.orthoLeft = -height * aspect / 2;
      camera.orthoRight = height * aspect / 2;
      focus.set(x, y, 0);
      camera.position.set(x, y, -750);
      camera.setTarget(focus);
    }
    // Close-up backgrounds are scaled independently from the hardware.
    // Place the limb by tangent angle, so changes in aspect never engulf the ship.
    function limb(body: typeof charts.earth, y: number, radius: number, bank: number, spin: number) {
      const forward = focus.subtract(camera.position).normalize();
      const right = Vector3.Cross(Vector3.Up(), forward).normalize();
      const up = Vector3.Cross(forward, right).scale(Math.cos(bank)).addInPlace(right.scale(Math.sin(bank)));
      const scale = 2 * Math.tan(camera.fov / 2);
      const angle = Math.atan(scale * radius);
      const centre = Math.atan(scale * y) - angle;
      const pos = camera.position.add(forward.scale(1400 * Math.cos(centre)))
        .addInPlace(up.scale(1400 * Math.sin(centre)));
      charts.place(body, pos, 1400 * Math.sin(angle), spin);
    }

    if (frame.phase.id === 'ascent' || frame.phase.id === 'outbound' || frame.phase.id === 'inbound') {
      if (frame.phase.id === 'ascent') chart(16, -100, 46, 67);
      else if (frame.phase.id === 'outbound') chart(50, 5, 389, 375);
      else chart(14, -6, 164, 148);
      charts.local(frame);
    } else if (launch) {
      const rise = padRise(time);
      track(6, 51 + rise * 0.84, 188, 83, -0.25, -0.13 - rise * 0.002);
    } else if (time < SHOTS.second) {
      const closer = smooth(time, SHOTS.ascent, t.firstCutoff);
      const climb = smooth(time, t.secondStart, SHOTS.second);
      track(7 + 11 * climb, 8 + 4 * climb, 185 - 56 * closer, 132, -0.24, -0.18);
      limb(charts.earth, -0.38 + 0.24 * closer, 2.5, -0.28, 0.04 * time);
    } else if (time < SHOTS.shroud) {
      const climb = smooth(time, t.thirdStart, SHOTS.shroud);
      track(3 + 12 * climb, 0, 78 - 12 * climb, 95, -0.35, 0.12);
      limb(charts.earth, -0.09, 1.9, -0.19, 0.04 * time);
    } else if (time < SHOTS.parking) {
      track(1, 0, 49 - 10 * smooth(time, SHOTS.shroud, t.parking), 54, 0.24, -0.12);
      limb(charts.earth, -0.13, 1.35, -0.31, 0.04 * time);
    } else if (time < SHOTS.restart) {
      chart(0, -12, 356, 285);
      charts.local(frame);
    } else if (time < SHOTS.solar) {
      const reveal = smooth(time, t.escape, t.escapeChart - 0.4);
      track(-6 + 8 * reveal, -9 + 10 * reveal, 58 - 37 * reveal, 66 - 37 * reveal, -0.34, -0.12);
      const recede = smooth(time, t.escape, t.escapeChart);
      limb(charts.earth, -0.13 - 0.14 * recede, 1.2 - 0.92 * recede, -0.56, frame.local!.spinRad);
    } else if (time < SHOTS.approach) {
      chart(0, 12, 496, 415);
      const pixels = engine.getRenderingCanvas()?.clientHeight || engine.getRenderHeight();
      charts.transfer(frame, Math.min(1.8, Math.max(1, 1.6 * height / pixels)));
    } else if (time < SHOTS.capture) {
      const approach = smooth(time, t.busRelease, t.insertion);
      track(0, -0.8, 21 - 3 * approach, 25, 0.3, -0.15);
      limb(charts.mars, -0.25 + 0.1 * approach, 0.64 + 0.8 * approach, 1.15 - 0.56 * approach, frame.local!.spinRad);
    } else if (time < SHOTS.entry) {
      chart(-47, -47, 320, 264);
      charts.local(frame);
    } else {
      const turn = smooth(time, t.landing - 1, t.end);
      track(-0.65 + 0.65 * turn, -0.85, 18 + turn * 3, 24, 0.25, -0.18 + turn * 0.4);
      limb(charts.mars, -0.19 + 0.5 * dust, 2.1 + 2.8 * dust, -0.3 * (1 - dust), 0.96 + 0.07 * (time - t.entry));
    }
    sky(time, aspect, height);
    sun.shadowFrustumSize = height > 120 ? 165 : height > 65 ? 92 : height > 25 ? 59 : 24;
    sun.position.copyFrom(focus).subtractInPlace(sun.direction.scale(180));
    scene.shadowsEnabled = QUALITY_PRESETS[quality].shadows && camera.mode === Camera.PERSPECTIVE_CAMERA;
    return frame;
  }
  return { show, camera, vehicle };
}

/** The survey is a hard stop. Only the player-confirmed entry segment may leave orbit. */
export async function playArrivalCinematic(
  engine: Engine,
  options: ArrivalCinematicOptions = {}
): Promise<void> {
  const { segment = 'launch', signal } = options;
  if (signal?.aborted || engine.isDisposed) return;
  const scene = new Scene(engine);
  try {
    const stage = createArrivalStage(scene, options.quality);
    let elapsed: number = segment === 'launch' ? 0 : t.survey;
    const end = segment === 'launch' ? t.survey : t.end;
    let title = '', detail = '';
    let last: number | null = null;
    const readyDeadline = performance.now() + 1300;
    let started = false;
    await new Promise<void>((resolve, reject) => {
      let done = false;
      const pause = () => { last = null; };
      const finish = (error?: unknown) => {
        if (done) return;
        done = true;
        engine.stopRenderLoop(render);
        signal?.removeEventListener('abort', stop);
        document.removeEventListener('visibilitychange', pause);
        scene.onDisposeObservable.removeCallback(stop);
        if (error) reject(error);
        else resolve();
      };
      const stop = () => finish();
      const render = () => {
        if (done) return;
        if (engine.isDisposed || scene.isDisposed) return stop();
        if (document.visibilityState === 'hidden') return pause();
        try {
          const now = performance.now();
          if (last !== null && started)
            elapsed = Math.min(end, elapsed + Math.min(0.25, Math.max(0, (now - last) / 1000)));
          last = now;
          const frame = stage.show(elapsed, segment);
          if (frame.title !== title || frame.detail !== detail) {
            title = frame.title;
            detail = frame.detail;
            options.onPhase?.(title, detail);
          }
          if (done) return;
          scene.render();
          if (elapsed === end) return stop();
          // Hold the first composition while the local shaders compile, with a hard limit.
          if (!started) started = now >= readyDeadline || scene.isReady();
        } catch (error) {
          finish(error);
        }
      };
      scene.onDisposeObservable.addOnce(stop);
      signal?.addEventListener('abort', stop, { once: true });
      document.addEventListener('visibilitychange', pause);
      if (signal?.aborted) stop();
      else engine.runRenderLoop(render);
    });
  } finally {
    if (!scene.isDisposed) scene.dispose();
  }
}
