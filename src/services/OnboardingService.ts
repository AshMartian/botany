import { gameSaves } from './GameSaves';
import { startColonyExperience } from './ColonyExperience';
import type { Scene } from '@babylonjs/core';
import { usePlaytestStore } from '@/stores/playtestStore';
import { useProductionStore } from '@/stores/productionStore';
import { useAppStore } from '@/stores/appStore';
export function startOnboarding(scene: Scene) {
  const client = gameSaves();
  const stopXP = startColonyExperience();
  const production = useProductionStore(),
    app = useAppStore(),
    playtest = usePlaytestStore();
  let previous = performance.now();
  const sample = () => {
    const now = performance.now(),
      seconds = (now - previous) / 1000;
    previous = now;
    if (client !== gameSaves() || !production.ready) return;
    void playtest.tick(seconds, !document.hidden && app.isPlayerSpawned && !app.isWorldLoading);
  };
  const timer = setInterval(sample, 1000);
  document.addEventListener('visibilitychange', sample);
  scene.onDisposeObservable.addOnce(() => {
    stopXP();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', sample);
    if (client !== gameSaves()) return;
    const finish = client.trackAction();
    void playtest
      .drainSamples()
      .catch((error) => console.warn('Measurement stop failed', error))
      .finally(finish);
  });
}
