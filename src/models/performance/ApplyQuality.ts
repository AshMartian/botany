import { setContactLight } from '@/models/scene/ContactLight';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { setWaterQuality } from '@/models/terrain/SurfaceWater';
import { watch } from 'vue';
import { GlowLayer, ShadowGenerator, type Scene } from '@babylonjs/core';
import { usePerformanceStore } from '@/stores/performanceStore';
import { QUALITY_PRESETS } from './QualityProfiles';
import performanceService from '@/services/PerformanceService';

// Keep the optional extra pass below the pixel count of a UHD frame. Never
// reduce native resolution when the window is already larger than that.
export function detailScale(width: number, height: number, limit: number) {
  if (width <= 0 || height <= 0) return 1;
  return (
    1 /
    Math.max(
      1,
      Math.min(1.5, Math.sqrt((3840 * 2160) / (width * height)), limit / Math.max(width, height))
    )
  );
}

/** Scene-owned watcher, shared by the surface and atlas engines. */
export function bindQuality(scene: Scene, surface = false): void {
  const store = usePerformanceStore();
  const engine = scene.getEngine();
  function scale() {
    const canvas = engine.getRenderingCanvas();
    const extra = surface && store.quality === 'high' && store.supersample && canvas;
    const value = extra
      ? detailScale(canvas.clientWidth, canvas.clientHeight, engine.getCaps().maxTextureSize)
      : QUALITY_PRESETS[store.quality].renderScale;
    engine.setHardwareScalingLevel(value);
  }
  const stop = watch(
    [() => store.quality, () => surface && store.supersample],
    ([quality], [previous]) => {
      const restart = surface && previous !== undefined && store.recording;
      if (restart) performanceService.stop();
      const preset = QUALITY_PRESETS[quality];
      scale();
      scene.shadowsEnabled = preset.shadows;
      for (const layer of scene.effectLayers ?? [])
        if (layer instanceof GlowLayer) layer.isEnabled = preset.glow;
      if (surface) {
        // On Low the clear color already matches the dusty horizon.
        scene.getMeshByName('Mars sky')?.setEnabled(quality !== 'low');
        // Contact-hardening penumbrae on High. Share the existing sun map
        // with the terrain and use fixed-kernel PCF on smaller devices.
        const sun = scene.getLightById('MainDirectionLight')?.getShadowGenerator();
        if (sun instanceof ShadowGenerator) {
          // Keep the wider penumbra search from picking up the receiver itself.
          sun.bias = quality === 'high' ? 0.00046 : 0.00018;
          sun.normalBias = quality === 'high' ? 0.029 : 0.013;
          if (quality === 'high') {
            sun.contactHardeningLightSizeUVRatio = 0.011;
            sun.useContactHardeningShadow = true;
          } else sun.usePercentageCloserFiltering = true;
        }
        setSurfaceQuality(scene, quality);
        setWaterQuality(scene, quality);
        setContactLight(scene, quality === 'high');
        scene.fogStart = preset.fogEnd / 2;
        scene.fogEnd = preset.fogEnd;
        window.terrainManager?.setRenderDistance(preset.terrainRadius);
      }
      if (restart) performanceService.start();
    },
    { immediate: true, flush: 'sync' }
  );
  if (surface) window.addEventListener('resize', scale);
  scene.onDisposeObservable.addOnce(() => {
    stop();
    if (surface) window.removeEventListener('resize', scale);
  });
}
