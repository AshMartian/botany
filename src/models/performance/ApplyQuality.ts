import { setContactLight } from '@/models/scene/ContactLight';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { setWaterQuality } from '@/models/terrain/SurfaceWater';
import { watch } from 'vue';
import { GlowLayer, type Scene } from '@babylonjs/core';
import { usePerformanceStore } from '@/stores/performanceStore';
import { QUALITY_PRESETS } from './QualityProfiles';
import performanceService from '@/services/PerformanceService';

/** Scene-owned watcher, shared by the surface and atlas engines. */
export function bindQuality(scene: Scene, surface = false): void {
  const store = usePerformanceStore();
  const stop = watch(
    () => store.quality,
    (quality, previous) => {
      const restart = surface && previous !== undefined && store.recording;
      if (restart) performanceService.stop();
      const preset = QUALITY_PRESETS[quality];
      scene.getEngine().setHardwareScalingLevel(preset.renderScale);
      scene.shadowsEnabled = preset.shadows;
      for (const layer of scene.effectLayers ?? [])
        if (layer instanceof GlowLayer) layer.isEnabled = preset.glow;
      if (surface) {
        // On Low the clear color already matches the dusty horizon.
        scene.getMeshByName('Mars sky')?.setEnabled(quality !== 'low');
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
  scene.onDisposeObservable.addOnce(stop);
}
