import { useStarshipStore } from '@/stores/starshipStore';
import { acceptsShortcut, gameplayCode } from '@/models/playerSelf/GameplayKeyboard';
import { usePerformanceStore } from '@/stores/performanceStore';
import { watch, type WatchStopHandle } from 'vue';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore } from '@/stores/playerStore';
import type { Scene, Camera } from '@babylonjs/core';

/** One entry point for keyboard, HUD and menu. Rendering belongs to OrbitalMap.vue. */
export default class GlobalMap {
  private stop: WatchStopHandle;
  private hiddenWorld: {
    camera: Camera;
    layerMask: number;
    renderTargets: boolean;
    animations: boolean;
    candidates: Scene['getActiveMeshCandidates'];
  } | null = null;
  private key = (event: KeyboardEvent) => {
    if (event.repeat || !acceptsShortcut(event)) return;
    const code = gameplayCode(event);
    const app = useAppStore();
    if (app.cinematicActive && !useStarshipStore().piloting) return;
    if (code === 'KeyM') {
      event.preventDefault();
      app.setMapOpen(!app.mapOpen);
    } else if (code === 'Escape' && app.mapOpen) {
      event.preventDefault();
      app.setMapOpen(false);
    }
  };

  constructor(private gameplayScene?: Scene) {
    window.addEventListener('keydown', this.key);
    this.stop = watch(
      () => [useAppStore().mapOpen, useAppStore().menuOpen, usePerformanceStore().panelOpen],
      ([mapOpen, menuOpen, performanceOpen]) => {
        if (mapOpen && this.gameplayScene?.activeCamera && !this.hiddenWorld) {
          const camera = this.gameplayScene.activeCamera;
          this.hiddenWorld = {
            camera,
            layerMask: camera.layerMask,
            renderTargets: this.gameplayScene.renderTargetsEnabled,
            animations: this.gameplayScene.animationsEnabled,
            candidates: this.gameplayScene.getActiveMeshCandidates,
          };
          camera.layerMask = 0;
          this.gameplayScene.renderTargetsEnabled = false;
          // The opaque atlas hides this scene. Keep its simulation observers ticking,
          // without interpolating invisible rigs or evaluating every hidden mesh.
          this.gameplayScene.animationsEnabled = false;
          const empty: ReturnType<Scene['getActiveMeshCandidates']> = { data: [], length: 0 };
          this.gameplayScene.getActiveMeshCandidates = () => empty;
        } else if (!mapOpen) this.restoreWorldRendering();
        if (mapOpen) window.miniMap?.hide();
        else window.miniMap?.show();
        if (mapOpen || menuOpen || performanceOpen) {
          if (document.pointerLockElement) document.exitPointerLock();
          const player = usePlayerStore().selfPlayer;
          if (player?.move) {
            const stopped = Object.fromEntries(
              Object.keys(player.move.forward).map((key) => [key, false])
            );
            usePlayerStore().setForward(player.id, stopped as typeof player.move.forward);
            usePlayerStore().setJump(player.id, false);
          }
        }
      },
      { flush: 'sync' }
    );
  }
  public async open(): Promise<void> {
    useAppStore().setMapOpen(true);
  }
  private restoreWorldRendering(): void {
    if (!this.hiddenWorld || !this.gameplayScene) return;
    this.hiddenWorld.camera.layerMask = this.hiddenWorld.layerMask;
    this.gameplayScene.renderTargetsEnabled = this.hiddenWorld.renderTargets;
    // Babylon skips its animation clock while disabled. Resume at this instant,
    // so time in the atlas cannot become a single large animation step.
    if (this.hiddenWorld.animations) this.gameplayScene.resetLastAnimationTimeFrame();
    this.gameplayScene.animationsEnabled = this.hiddenWorld.animations;
    this.gameplayScene.getActiveMeshCandidates = this.hiddenWorld.candidates;
    this.hiddenWorld = null;
  }
  public dispose(): void {
    this.stop();
    this.restoreWorldRendering();
    window.removeEventListener('keydown', this.key);
    useAppStore().setMapOpen(false);
  }
}
