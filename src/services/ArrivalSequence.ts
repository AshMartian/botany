import type { Engine, Scene } from '@babylonjs/core';
import { ref } from 'vue';
import { usePerformanceStore } from '@/stores/performanceStore';
import type { MapPoint } from '@/models/navigation/AtlasCoordinates';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { playArrivalCinematic } from './ArrivalCinematic';
import { getPersonalStarship, type startPersonalStarship } from './PersonalStarship';

// Skip is a playback preference. Only ending the session can cancel terrain preparation.
let controller: { lifetime: AbortController; playback: AbortController } | null = null;
export const arrivalSegment = ref<'launch' | 'entry' | null>(null);
let resetArrival: (() => void) | null = null;
let chooseLanding: ((point: MapPoint | null) => void) | null = null;
export function confirmArrivalLanding(point: MapPoint): void {
  if (![point.x, point.z].every(Number.isFinite)) return;
  chooseLanding?.({ ...point });
  chooseLanding = null;
}
export function skipArrivalSequence(): void {
  controller?.playback.abort();
  getPersonalStarship()?.skip();
}
export function stopArrivalSequence(): void {
  resetArrival?.();
  resetArrival = null;
  controller?.lifetime.abort();
  controller?.playback.abort();
  controller = null;
  arrivalSegment.value = null;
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
  if ((!fresh && !state.replacementPending) || state.arrivalSeen || state.pendingCrash) return;
  const app = useAppStore();
  const lifetime = new AbortController();
  const playback = new AbortController();
  controller = { lifetime, playback };
  arrivalSegment.value = 'launch';
  const current = () => controller?.lifetime === lifetime && ship.current() && !scene.isDisposed;
  resetArrival = () => {
    if (!current()) return;
    arrivalSegment.value = null;
    app.cinematicActive = false;
    state.selectingLanding = false;
    app.setMapOpen(false);
    state.cinematic = false;
    if (scene.metadata) scene.metadata.arrivalCinematic = false;
  };
  state.cinematic = true;
  state.title = 'PIONEER / 1986';
  state.detail = 'A robot. A shuttle. The beginning of a human world.';
  app.cinematicActive = true;
  window.miniMap?.hide();
  document.exitPointerLock?.();
  window.dispatchEvent(new Event('blur'));
  const key = (event: KeyboardEvent) => {
    if (!current() || state.selectingLanding) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      skipArrivalSequence();
    }
    if (!['Tab', 'Enter', ' '].includes(event.key)) event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', key, true);
  const movie = async (segment: 'launch' | 'entry') => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) playback.abort();
    if (playback.signal.aborted) return;
    scene.metadata = { ...scene.metadata, arrivalCinematic: true };
    try {
      await playArrivalCinematic(scene.getEngine() as Engine, {
        segment,
        signal: playback.signal,
        quality: usePerformanceStore().quality,
        onPhase(title, detail) {
          if (!current()) return;
          state.title = title;
          state.detail = detail;
        },
      });
    } catch (error) {
      // Graphics failures must not strand a new game before its mandatory survey.
      if (current()) console.warn('Pioneer film unavailable', error);
    } finally {
      if (current()) scene.metadata.arrivalCinematic = false;
    }
  };
  try {
    await movie('launch');
    let entryShown = false;
    while (current()) {
      state.title = 'Pioneer in Mars orbit';
      state.detail = 'Choose a landing site. Plan for tomorrow’s shoreline.';
      const selection = new Promise<MapPoint | null>((resolve) => {
        chooseLanding = resolve;
      });
      state.selectingLanding = true;
      app.setMapOpen(true);
      const point = await selection;
      if (!point || !current()) break;
      arrivalSegment.value = 'entry';
      state.selectingLanding = false;
      app.setMapOpen(false);
      if (!entryShown) {
        await movie('entry');
        entryShown = true;
      }
      if (!current()) break;
      if (await ship.arriveAt(point, lifetime.signal, playback.signal)) {
        if (!current()) break;
        if (!(await state.markArrivalSeen(current)) && current())
          throw Error('Arrival receipt could not be confirmed.');
        break;
      }
    }
  } catch (error) {
    if (!current()) return;
    console.error('Arrival sequence could not finish:', error);
    state.error = state.replacementPending
      ? 'Replacement mission interrupted. Reload to choose a landing site again.'
      : 'Arrival interrupted. Open the atlas to summon your shuttle.';
  } finally {
    window.removeEventListener('keydown', key, true);
    if (current()) {
      chooseLanding = null;
      resetArrival?.();
      resetArrival = null;
      window.miniMap?.show();
      document.getElementById('canvas')?.focus({ preventScroll: true });
      controller = null;
    }
  }
}
