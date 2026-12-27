// Client coordinates match elementFromPoint, the drone pick ray and the room grid.
export interface CatalogDrag {
  phase: 'move' | 'drop' | 'cancel';
  x: number;
  y: number;
}
