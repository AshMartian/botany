import { expect, type Locator } from '@playwright/test';

export async function inspectorBounds(control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw Error(`Missing inspector control ${control}`);
  return box;
}

export async function expectRightInspector(panel: Locator, width: number, height: number) {
  await expect(panel.getByRole('button', { name: /(?:Expand|Collapse) command dock/ })).toHaveCount(
    0
  );
  await expect(async () => {
    const { left, right, top, bottom, overflow } = await panel.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return {
        left: box.left,
        right: innerWidth - box.right,
        top: box.top,
        bottom: innerHeight - box.bottom,
        overflow: element.scrollWidth - element.clientWidth,
      };
    });
    expect(left).toBeGreaterThanOrEqual(width * 0.5);
    expect(right).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(20);
    expect(top).toBeLessThanOrEqual(Math.min(110, height * 0.35));
    expect(bottom).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeLessThanOrEqual(20);
    expect(overflow).toBeLessThan(2);
  }).toPass({ timeout: 5000 });
}
