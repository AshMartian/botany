import type { Engine, Scene } from '@babylonjs/core';
import type { MapPoint } from '@/models/navigation/AtlasCoordinates';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { playArrivalCinematic } from './ArrivalCinematic';
import { getPersonalStarship, type startPersonalStarship } from './PersonalStarship';

let controller: AbortController | null = null;
let chooseLanding: ((point: MapPoint | null) => void) | null = null;
export function confirmArrivalLanding(point: MapPoint): void {
  if (![point.x, point.z].every(Number.isFinite)) return;
  chooseLanding?.({ ...point });
  chooseLanding = null;
}
export function skipArrivalSequence(): void {
  controller?.abort();
  getPersonalStarship()?.skip();
}
export function stopArrivalSequence(): void {
  controller?.abort();
  controller = null;
  chooseLanding?.(null);
  chooseLanding = null;
}

/** Orbit is a player decision: Skip advances to the survey, never chooses a site. */
export async function startArrivalSequence(
  scene: Scene,
  ship: ReturnType<typeof startPersonalStarship>,
  fresh: boolean
): Promise<void> {
  const state = useStarshipStore();
  if (!fresh || state.arrivalSeen) return;
  const app = useAppStore();
  const abort = new AbortController();
  controller = abort;
  state.cinematic = true;
  state.title = 'PIONEER / 1986';
  state.detail = 'A robot. A shuttle. The beginning of a human world.';
  app.cinematicActive = true;
  window.miniMap?.hide();
  document.exitPointerLock?.();
  window.dispatchEvent(new Event('blur'));
  const key = (event: KeyboardEvent) => {
    if (state.selectingLanding) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      skipArrivalSequence();
    }
    if (!['Tab', 'Enter', ' '].includes(event.key)) event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', key, true);
  const movie = async (segment: 'launch' | 'entry') => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || abort.signal.aborted)
      return;
    scene.metadata = { ...scene.metadata, arrivalCinematic: true };
    try {
      await playArrivalCinematic(scene.getEngine() as Engine, {
        segment,
        signal: abort.signal,
        onPhase(title, detail) {
          state.title = title;
          state.detail = detail;
        },
      });
    } finally {
      if (!scene.isDisposed) scene.metadata.arrivalCinematic = false;
    }
  };
  try {
    await movie('launch');
    let entryShown = false;
    while (!scene.isDisposed) {
      state.title = 'Pioneer in Mars orbit';
      state.detail = 'Choose a landing site. Plan for tomorrow’s shoreline.';
      const selection = new Promise<MapPoint | null>((resolve) => {
        chooseLanding = resolve;
      });
      state.selectingLanding = true;
      app.setMapOpen(true);
      const point = await selection;
      if (!point || scene.isDisposed) break;
      state.selectingLanding = false;
      app.setMapOpen(false);
      if (!entryShown) {
        await movie('entry');
        entryShown = true;
      }
      if (scene.isDisposed) break;
      if (await ship.arriveAt(point, abort.signal)) {
        state.markArrivalSeen();
        break;
      }
    }
  } catch (error) {
    console.error('Arrival sequence could not finish:', error);
    state.error = 'Arrival interrupted. Open the atlas to summon your shuttle.';
  } finally {
    if (controller === abort) controller = null;
    chooseLanding = null;
    window.removeEventListener('keydown', key, true);
    app.cinematicActive = false;
    state.selectingLanding = false;
    app.setMapOpen(false);
    state.cinematic = false;
    window.miniMap?.show();
    if (!scene.isDisposed) scene.metadata.arrivalCinematic = false;
    document.getElementById('canvas')?.focus({ preventScroll: true });
  }
}
