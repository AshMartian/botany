import { Engine } from '@babylonjs/core';

/** Match AbstractEngine's initial resize before a fresh canvas owns GPU storage. */
export function createAtlasEngine(canvas: HTMLCanvasElement, renderScale: number): Engine {
  const ratio = window.devicePixelRatio || 1;
  const initialScale = 1 / Math.min(1 / renderScale, ratio);
  const rect = canvas.getBoundingClientRect();
  const width =
    ((canvas.clientWidth || rect.width || canvas.width * initialScale || 100) / initialScale) | 0;
  const height =
    ((canvas.clientHeight || rect.height || canvas.height * initialScale || 100) / initialScale) |
    0;
  // Setting either dimension after getContext resets WebGL's drawing buffer.
  // These assignments happen before Engine requests its context, so its first
  // resize is a no-op. AA and the selected final pixel budget are unchanged.
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const engine = new Engine(
    canvas,
    true,
    {
      stencil: true,
      limitDeviceRatio: 1 / renderScale,
      loseContextOnDispose: true,
    },
    true
  );
  engine.adaptToDeviceRatio = false;
  return engine;
}
