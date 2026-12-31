import { installTerrainCollisions } from '@/models/terrain/TerrainCollisions';
import {
  Engine,
  RollingAverage,
  Scene as BabylonScene,
  SceneLoader,
  ArcRotateCamera,
  Vector3,
} from '@babylonjs/core';

import Environment from '@/models/scene/Environment';
import { bindQuality } from '@/models/performance/ApplyQuality';
import performanceService from '@/services/PerformanceService';

export default class GameScene {
  babylonScene: BabylonScene;
  engine: Engine;

  constructor(engine: Engine) {
    this.babylonScene = new BabylonScene(engine);
    installTerrainCollisions(this.babylonScene);
    globalThis.scene = this.babylonScene;
    this.engine = engine;
    performanceService.attach(this.babylonScene, 'surface');
    window.__GAME_PERF__ = performanceService;

    // Create default camera
    this.createDefaultCamera();

    const rollingAverage = new RollingAverage(60);
    globalThis.average = 1;

    globalThis.scene.onBeforeRenderObservable.add(() => {
      // Bound physics displacement after shader compilation, tab suspension or a slow frame.
      // The active simulation already drops catch-up time rather than advancing offline.
      rollingAverage.add(Math.min(3, Math.max(0, globalThis.scene.getAnimationRatio())));
      globalThis.average = rollingAverage.average;
    });
  }

  private createDefaultCamera(): void {
    // Create and position a default camera
    const camera = new ArcRotateCamera(
      'defaultCamera',
      -Math.PI / 2,
      Math.PI / 2.5,
      15,
      Vector3.Zero(),
      this.babylonScene
    );

    // Position camera above terrain
    camera.position = new Vector3(0, 50, -20);
    camera.attachControl(this.engine.getRenderingCanvas(), true);
    camera.minZ = 0.1;
    camera.speed = 0.5;

    // Set as active camera
    this.babylonScene.activeCamera = camera;

    // Enable debug layer in development only when explicitly requested via ?inspector=1
    if (import.meta.env.DEV && window.location.search.includes('inspector=1')) {
      import('@babylonjs/inspector')
        .then(() => {
          this.babylonScene.debugLayer.show();
        })
        .catch((err) => console.warn('Inspector load skipped:', err));
    }
  }

  async load(callbackLoad: () => void | Promise<void>) {
    const resize = () => this.engine.resize();
    window.addEventListener('resize', resize);
    const canvas = this.engine.getRenderingCanvas();
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && canvas ? new ResizeObserver(resize) : null;
    if (canvas) resizeObserver?.observe(canvas);
    this.babylonScene.onDisposeObservable.addOnce(() => {
      window.removeEventListener('resize', resize);
      resizeObserver?.disconnect();
    });

    SceneLoader.CleanBoneMatrixWeights = true;
    SceneLoader.ShowLoadingScreen = false;

    // For Mars terrain, we'll use procedural generation instead of loading a static map
    // But we'll keep the option to load a map for other levels
    // if (storeVuex.state.levelId === 1) {
    try {
      const ready = callbackLoad();
      const divFps = document.getElementById('fps_counter') as HTMLElement | null;
      this.optimize();

      let lastFpsUpdate = 0;
      this.engine.runRenderLoop(() => {
        if (!this.babylonScene.metadata?.arrivalCinematic) this.babylonScene.render();
        if (divFps) {
          const now = performance.now();
          if (now - lastFpsUpdate >= 250) {
            lastFpsUpdate = now;
            divFps.textContent = this.engine.getFps().toFixed() + ' fps';
          }
        }
      });
      await ready;
    } catch (e) {
      console.error(e);
      throw e;
    }
    // }
    // If we wanted to have a static map for other levels, we could uncomment the following code
    // else {
    //   const fileName = 'map.babylon';
    //   const filePath =
    //     import.meta.env.VUE_APP_RESOURCES_PATH + 'graphics/level_' + storeVuex.state.levelId + '/';

    //   const timestamp = 1;
    //   const filePathWithTimestamp = fileName + '?timestamp=' + timestamp;

    //   SceneLoader.Append(
    //     filePath,
    //     filePathWithTimestamp,
    //     this.babylonScene,
    //     () => {
    //       try {
    //         callbackLoad();
    //         const divFps = document.getElementById('fps_counter') as HTMLElement;
    //         this.optimize();

    //         this.engine.runRenderLoop(() => {
    //           this.babylonScene.render();
    //           divFps.innerHTML = this.engine.getFps().toFixed() + ' fps';
    //         });
    //       } catch (e) {
    //         console.error(e);
    //       }
    //     },
    //     null,
    //     (scene, message, error) => {
    //       console.error(error, message);
    //     }
    //   );
    // }
  }

  private optimize() {
    const scene = globalThis.scene;
    scene.disablePhysicsEngine();
    scene.skipPointerMovePicking = true;
  }

  setEnvironment() {
    const environment = new Environment();
    environment.setupHDR();
    environment.setupGlow();
    environment.setupFog();
    environment.setupLightAndShadow();
    environment.setupLightPoints();
    bindQuality(this.babylonScene, true);
    if (new URLSearchParams(location.search).get('profile') === '1') performanceService.start();
  }
}
