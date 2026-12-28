import { expect, test, vi } from 'vitest';
vi.mock('@/models/navigation/LiveMapTileAdapter', () => ({
  getLiveMapTileAdapter: () => ({
    subscribe: () => () => undefined,
    overview: () => Promise.reject(new Error('No overview source in seam-only test')),
  }),
}));
import { SurveyOverview } from '@/models/navigation/SurveyOverview';

test('polar fallback bounds repeated world images while preserving the longitude seam', () => {
  const overview = new SurveyOverview(() => undefined);
  Object.assign(overview, { color: document.createElement('canvas') });
  const drawImage = vi.fn();
  const context = { drawImage } as unknown as CanvasRenderingContext2D;
  overview.draw(context, {
    center: { x: 0, z: 0.003 },
    span: 100,
    latitudeScale: 1e-6,
    width: 400,
    height: 300,
    water: false,
    level: 0,
  });
  expect(drawImage.mock.calls.length).toBeLessThanOrEqual(3);
  drawImage.mockClear();
  overview.draw(context, {
    center: { x: 0, z: 4608 },
    span: 128,
    latitudeScale: 1,
    width: 400,
    height: 300,
    water: false,
    level: 0,
  });
  expect(drawImage).toHaveBeenCalledTimes(2);
  expect(drawImage.mock.calls[0][1]).toBeLessThan(0);
  expect(drawImage.mock.calls[1][1]).toBe(200);
  overview.dispose();
});
