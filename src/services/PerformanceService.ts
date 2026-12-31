import { Scene, SceneInstrumentation, EngineInstrumentation } from '@babylonjs/core';
import {
  FrameWindow,
  type PerformanceScope,
  type FrameSummary,
  type FrameSample,
} from '@/models/performance/FrameWindow';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';

interface SceneMetrics {
  source: 'surface' | 'globe';
  cpuMs: number | null;
  renderMs: number | null;
  animationMs: number | null;
  activeMeshMs: number | null;
  renderTargetsMs: number | null;
  gpuMs: number | null;
  drawCalls: number | null;
  activeMeshes: number;
  totalMeshes: number;
  activeTriangles: number;
  totalVertices: number;
  renderWidth: number;
  renderHeight: number;
  renderScale: number;
  textures: number;
}
interface Capture {
  scene: Scene;
  scope: 'surface' | 'globe';
  instrumentation: SceneInstrumentation | null;
  gpu: EngineInstrumentation | null;
}
export interface PerformanceSnapshot {
  enabled: boolean;
  scope: PerformanceScope;
  quality: string;
  summary: FrameSummary;
  scene: SceneMetrics | null;
  chunks: number;
  loading: boolean;
  zones: Record<string, { averageMs: number; maxMs: number; calls: number }>;
  longTasks: { count: number; maxMs: number; supported: boolean };
  terrainWorker?: import('./ExcavationJobs').ExcavationJobs['diagnostics'];
  terrainAssets?: { expected: number; observed: number; ready: number; failed: number };
}

/** Explicit local capture. No uploads; bounded samples and no per-frame Vue writes. */
export class PerformanceService {
  private captures = new Map<Scene, Capture>();
  private frames = new FrameWindow(600);
  private latestFrame: FrameSample | null = null;
  private frameZones: Record<string, number> = {};
  private slowestFrames: FrameSample[] = [];
  private sessionFrames = 0;
  private measuredMs = 0;

  /** Constant-cost read for benchmark sampling; no report sorting on the render path. */
  getFrameSample(): Readonly<FrameSample> | null {
    return this.latestFrame;
  }
  private zones: Record<string, { total: number; maxMs: number; calls: number }> = {};
  private scope: PerformanceScope = 'surface';
  private surveyBackdrop = false;
  private enabled = false;
  private raf = 0;
  private previous: number | null = null;
  private startedAt = 0;
  private taskObserver: PerformanceObserver | null = null;
  private longTasks = { count: 0, maxMs: 0, supported: false };
  private cached: PerformanceSnapshot | null = null;
  private cacheTime = -Infinity;
  private visibility = () => {
    this.previous = null;
    this.latestFrame = null;
    this.frameZones = {};
  };
  private device: Record<string, unknown> = {};

  attach(scene: Scene, scope: 'surface' | 'globe'): void {
    if (this.captures.has(scene)) return;
    const capture: Capture = { scene, scope, instrumentation: null, gpu: null };
    this.captures.set(scene, capture);
    if (this.enabled) this.instrument(capture);
    scene.onDisposeObservable.addOnce(() => {
      this.release(capture);
      this.captures.delete(scene);
      if (scope === 'surface') this.stop();
    });
  }
  setScope(scope: PerformanceScope): void {
    this.scope = scope;
    this.cacheTime = -Infinity;
    this.previous = null;
    this.latestFrame = null;
    this.frameZones = {};
  }
  setSurveyBackdrop(active: boolean): void {
    if (this.surveyBackdrop === active) return;
    this.surveyBackdrop = active;
    this.cacheTime = -Infinity;
    this.latestFrame = null;
  }
  /** Readiness is polled outside measurement; shader/material checks may themselves do work. */
  getReadiness(): { scope: PerformanceScope; ready: boolean; pendingChunks: number | null } {
    const capture = [...this.captures.values()].find(
      (entry) =>
        entry.scope ===
          (this.scope === 'globe' || (this.scope === 'survey' && this.surveyBackdrop)
            ? 'globe'
            : 'surface') && !entry.scene.isDisposed
    );
    return {
      scope: this.scope,
      ready:
        (this.scope === 'survey' && !this.surveyBackdrop) || (capture?.scene.isReady() ?? false),
      pendingChunks: window.terrainManager?.loadingChunkCount ?? null,
    };
  }
  private instrument(capture: Capture): void {
    if (capture.instrumentation || capture.scene.isDisposed) return;
    const stats = new SceneInstrumentation(capture.scene);
    stats.captureFrameTime = true;
    stats.captureRenderTime = true;
    stats.captureAnimationsTime = true;
    stats.captureActiveMeshesEvaluationTime = true;
    stats.captureRenderTargetsRenderTime = true;
    capture.instrumentation = stats;
    const engine = capture.scene.getEngine();
    if (engine.getCaps().timerQuery) {
      const gpu = new EngineInstrumentation(engine);
      gpu.captureGPUFrameTime = true;
      capture.gpu = gpu;
    }
  }
  private release(capture: Capture): void {
    capture.instrumentation?.dispose();
    capture.gpu?.dispose();
    capture.instrumentation = null;
    capture.gpu = null;
  }
  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.startedAt = performance.now();
    this.previous = null;
    this.frames.clear();
    this.latestFrame = null;
    this.frameZones = {};
    this.slowestFrames = [];
    this.sessionFrames = 0;
    this.measuredMs = 0;
    this.zones = {};
    this.longTasks = { count: 0, maxMs: 0, supported: false };
    this.cacheTime = -Infinity;
    usePerformanceStore().recording = true;
    this.captures.forEach((capture) => this.instrument(capture));
    document.addEventListener('visibilitychange', this.visibility);
    if (
      typeof PerformanceObserver !== 'undefined' &&
      PerformanceObserver.supportedEntryTypes?.includes('longtask')
    ) {
      this.longTasks.supported = true;
      this.taskObserver = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.longTasks.count++;
          this.longTasks.maxMs = Math.max(this.longTasks.maxMs, entry.duration);
        }
      });
      this.taskObserver.observe({ entryTypes: ['longtask'] });
    }
    this.device = {
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency ?? null,
      devicePixelRatio: window.devicePixelRatio,
      viewport: { width: innerWidth, height: innerHeight },
    };
    const tick = (now: number) => {
      if (!this.enabled) return;
      const app = useAppStore();
      if (document.hidden || app.isWorldLoading || !app.isPlayerSpawned) {
        this.previous = null;
        this.latestFrame = null;
        this.frameZones = {};
      } else {
        if (this.previous !== null) {
          const metrics = this.readScene();
          const sample: FrameSample = {
            frameMs: now - this.previous,
            elapsedMs: now - this.startedAt,
            scope: this.scope,
            sceneScope: metrics?.source ?? null,
            cpuMs: metrics?.cpuMs ?? null,
            gpuMs: metrics?.gpuMs ?? null,
            renderMs: metrics?.renderMs ?? null,
            animationMs: metrics?.animationMs ?? null,
            activeMeshMs: metrics?.activeMeshMs ?? null,
            renderTargetsMs: metrics?.renderTargetsMs ?? null,
            drawCalls: metrics?.drawCalls ?? null,
            activeTriangles: metrics?.activeTriangles ?? null,
            totalMeshes: metrics?.totalMeshes ?? null,
            textures: metrics?.textures ?? null,
            chunks: window.terrainManager?.loadedChunks.size ?? 0,
            pendingChunks: window.terrainManager?.loadingChunkCount ?? null,
            zones: this.frameZones,
          };
          this.latestFrame = sample;
          this.frames.add(sample);
          this.sessionFrames++;
          this.measuredMs += sample.frameMs;
          if (
            this.slowestFrames.length < 24 ||
            sample.frameMs > this.slowestFrames[this.slowestFrames.length - 1].frameMs
          ) {
            this.slowestFrames.push(sample);
            this.slowestFrames.sort((a, b) => b.frameMs - a.frameMs);
            this.slowestFrames.length = Math.min(24, this.slowestFrames.length);
          }
        }
        this.frameZones = {};
        this.previous = now;
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }
  stop(): void {
    if (!this.enabled) return;
    this.snapshot(true);
    this.enabled = false;
    this.previous = null;
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.visibility);
    this.taskObserver?.disconnect();
    this.taskObserver = null;
    this.captures.forEach((capture) => this.release(capture));
    usePerformanceStore().recording = false;
    if (this.cached) this.cached.enabled = false;
  }
  begin(): number | null {
    return this.enabled ? performance.now() : null;
  }
  /** Time synchronous CPU work only; never include an IndexedDB wait in a frame zone. */
  measure<T>(name: string, operation: () => T): T {
    const start = this.begin();
    try {
      return operation();
    } finally {
      this.end(name, start);
    }
  }
  end(name: string, start: number | null): void {
    if (!this.enabled || start === null) return;
    const elapsed = performance.now() - start;
    const zone = this.zones[name] ?? (this.zones[name] = { total: 0, maxMs: 0, calls: 0 });
    zone.total += elapsed;
    zone.maxMs = Math.max(zone.maxMs, elapsed);
    zone.calls++;
    this.frameZones[name] = (this.frameZones[name] ?? 0) + elapsed;
  }
  private readScene(): SceneMetrics | null {
    if (this.scope === 'survey' && !this.surveyBackdrop) return null;
    const capture = [...this.captures.values()].find(
      (capture) =>
        capture.scope ===
          (this.scope === 'globe' || this.scope === 'survey' ? 'globe' : 'surface') &&
        !capture.scene.isDisposed
    );
    if (!capture) return null;
    const { scene, instrumentation: stats, gpu } = capture;
    const engine = scene.getEngine();
    const gpuValue = gpu?.gpuFrameTimeCounter.current;
    return {
      source: capture.scope,
      cpuMs: stats?.frameTimeCounter.current ?? null,
      renderMs: stats?.renderTimeCounter.current ?? null,
      animationMs: stats?.animationsTimeCounter.current ?? null,
      activeMeshMs: stats?.activeMeshesEvaluationTimeCounter.current ?? null,
      renderTargetsMs: stats?.renderTargetsRenderTimeCounter.current ?? null,
      gpuMs: gpuValue && gpuValue > 0 ? gpuValue / 1e6 : null,
      drawCalls: stats?.drawCallsCounter.current ?? null,
      activeMeshes: scene.getActiveMeshes().length,
      totalMeshes: scene.meshes.length,
      activeTriangles: Math.round(scene.getActiveIndices() / 3),
      totalVertices: scene.getTotalVertices(),
      renderWidth: engine.getRenderWidth(),
      renderHeight: engine.getRenderHeight(),
      renderScale: engine.getHardwareScalingLevel(),
      textures: scene.textures.length,
    };
  }
  snapshot(force = false): PerformanceSnapshot {
    if (this.cached && (!this.enabled || (!force && performance.now() - this.cacheTime < 1000)))
      return this.cached;
    this.cacheTime = performance.now();
    const zones = Object.fromEntries(
      Object.entries(this.zones).map(([name, value]) => [
        name,
        { averageMs: value.total / value.calls, maxMs: value.maxMs, calls: value.calls },
      ])
    );
    const surface = [...this.captures.values()].find((c) => c.scope === 'surface')?.scene;
    const assets = surface?.textures.filter((t) =>
      /\/textures\/mars\/.*\.jpg(?:\?|$)/.test(t.name)
    );
    this.cached = {
      enabled: this.enabled,
      scope: this.scope,
      quality: usePerformanceStore().quality,
      summary: this.frames.summary(this.scope),
      scene: this.readScene(),
      chunks: window.terrainManager?.loadedChunks.size ?? 0,
      loading: useAppStore().isWorldLoading,
      zones,
      longTasks: { ...this.longTasks },
      terrainAssets: assets && {
        expected: 6,
        observed: assets.length,
        ready: assets.filter((t) => t.isReady() && !!t.getInternalTexture()).length,
        failed: assets.filter((t) => !!(t as unknown as { _loadingError?: boolean })._loadingError)
          .length,
      },
      terrainWorker: structuredClone(
        [...this.captures.values()].find((c) => c.scope === 'surface')?.scene.metadata
          ?.excavationWorker
      ),
    };
    return this.cached;
  }
  report(): object {
    const snapshot = this.snapshot(true);
    return {
      schemaVersion: 2,
      capturedAt: new Date().toISOString(),
      device: this.device,
      notes: [
        'Local report: no player/save contents or coordinates.',
        'Rolling window: newest 600 visible gameplay frames; hidden/loading intervals excluded.',
        'Session totals and 24 slowest frames preserve earlier hitches beyond the rolling window.',
        'Survey scene counters identify a live globe backdrop; paused canvas-only views keep scene counters null.',
        'Frame zones may overlap scene phases; async loading count is context, not measured CPU attribution.',
        'CPU timings measure JavaScript/render submission, not GPU completion.',
        'Terrain worker phases run off-thread; worker elapsed time is not main-thread frame CPU.',
        'Unsupported or unresolved GPU/long-task metrics remain unavailable.',
      ],
      budgetMs: { fps60: 1000 / 60, fps30: 1000 / 30 },
      snapshot,
      scopes: {
        surface: this.frames.summary('surface'),
        globe: this.frames.summary('globe'),
        survey: this.frames.summary('survey'),
      },
      frames: this.frames.values(),
      session: {
        frames: this.sessionFrames,
        measuredMs: this.measuredMs,
        fps: this.measuredMs > 0 ? (this.sessionFrames * 1000) / this.measuredMs : null,
      },
      slowestFrames: this.slowestFrames.slice(),
    };
  }
}
export const performanceService = new PerformanceService();
export default performanceService;
