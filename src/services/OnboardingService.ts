import { startColonyExperience } from './ColonyExperience';
import type { Scene } from '@babylonjs/core';
import { usePlaytestStore } from '@/stores/playtestStore';
import { useProductionStore } from '@/stores/productionStore';
import { useAppStore } from '@/stores/appStore';
export function startOnboarding(scene: Scene) {
  const stopXP = startColonyExperience();
  let previous = performance.now();
  const sample = () => {
    const now = performance.now(),
      seconds = (now - previous) / 1000;
    previous = now;
    if (!useProductionStore().ready) return;
    const app = useAppStore();
    usePlaytestStore().tick(
      seconds,
      !document.hidden && app.isPlayerSpawned && !app.isWorldLoading
    );
  };
  const timer = setInterval(sample, 1000);
  document.addEventListener('visibilitychange', sample);
  scene.onDisposeObservable.addOnce(() => {
    stopXP();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', sample);
  });
}
