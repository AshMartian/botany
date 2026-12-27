import { Vector3, type TransformNode } from '@babylonjs/core';
import { bounds, type Item, type Position } from '@/models/building/InteriorLayout';
import type { ConstructionView } from './ConstructionView';

// Intersection and projection use the same local deck as the cutaway. A
// terrain ray would miss elevated decks and rotated or offset foundations.
export function localDeckPoint(
  view: Pick<ConstructionView, 'plane'>,
  root: TransformNode,
  height: number,
  x: number,
  y: number
) {
  const matrix = root.computeWorldMatrix(true);
  const worldY = Vector3.TransformCoordinates(new Vector3(0, height, 0), matrix).y;
  const p = view.plane(x, y, worldY);
  if (!p) return;
  return Vector3.TransformCoordinates(new Vector3(p.x, worldY, p.z), matrix.clone().invert());
}

export function furnishingAt(items: Item[], at: Position, scale: number) {
  return items.findIndex((item) => {
    const { w, d } = bounds(item);
    return (
      Math.abs(at.x - item.x) <= (w * scale) / 2 + 0.08 &&
      Math.abs(at.z - item.z) <= (d * scale) / 2 + 0.08
    );
  });
}

export function editFurnishing(items: Item[], index: number, item?: Item) {
  const next = items.slice();
  if (index < 0) {
    if (item) next.push(item);
  } else if (item) next[index] = item;
  else next.splice(index, 1);
  return next;
}
