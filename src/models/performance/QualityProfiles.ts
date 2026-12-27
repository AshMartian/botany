export type QualityLevel = 'low' | 'balanced' | 'high';
export type QualityMode = QualityLevel | 'auto';
export const QUALITY_PRESETS = {
  low: {
    renderScale: 1.5,
    terrainRadius: 1,
    shadows: false,
    glow: false,
    fogEnd: 250,
    targetFps: 30,
  },
  balanced: {
    renderScale: 1.2,
    terrainRadius: 2,
    shadows: true,
    glow: false,
    fogEnd: 450,
    targetFps: 30,
  },
  high: { renderScale: 1, terrainRadius: 3, shadows: true, glow: true, fogEnd: 800, targetFps: 60 },
} as const;
export function isQualityMode(value: unknown): value is QualityMode {
  return value === 'auto' || value === 'low' || value === 'balanced' || value === 'high';
}
export function resolveQuality(mode: QualityMode, touchDevice: boolean): QualityLevel {
  return mode === 'auto' ? (touchDevice ? 'low' : 'high') : mode;
}
