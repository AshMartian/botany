import { it, expect } from 'vitest';
import { QUALITY_PRESETS, resolveQuality } from '@/models/performance/QualityProfiles';
it('automatically chooses a conservative touch-device budget without overriding manual quality', () => {
  expect(resolveQuality('auto', true)).toBe('low');
  expect(resolveQuality('auto', false)).toBe('high');
  expect(resolveQuality('high', true)).toBe('high');
  expect(resolveQuality('low', false)).toBe('low');
});
it('bounds low and high terrain view budgets within the existing streaming limit', () => {
  expect(QUALITY_PRESETS.low.terrainRadius).toBe(1);
  expect(QUALITY_PRESETS.high.terrainRadius).toBe(3);
  expect(QUALITY_PRESETS.low.renderScale).toBeGreaterThan(QUALITY_PRESETS.high.renderScale);
  expect(QUALITY_PRESETS.low.shadows).toBe(false);
  expect(QUALITY_PRESETS.low.glow).toBe(false);
});
