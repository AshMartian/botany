import { test, expect } from '@playwright/test';

// Visual acceptance fixtures only. Every value here is selected through a
// visible player control in a new, level-one colony.
const cream = {
  paint: '#e7dfcc',
  trim: '#b8b4a8',
  frame: '#2b2927',
  light: '#68f2ff',
  head: 93,
  depth: 104,
  fingers: 'Servo',
  shoulderWidth: 105,
  dust: 26,
  wear: 9,
};
const checks: Record<string, Record<string, string | number>> = {
  industrial: {
    paint: '#cc6327',
    trim: '#877668',
    frame: '#2d2825',
    light: '#ffe0af',
    head: 90,
    aerial: 'Dual',
    helmet: 'Cowl',
    visor: 'Goggles',
    optics: 'Lenses',
    chestColor: '#766659',
    torso: 'Cuirass',
    width: 108,
    depth: 104,
    shoulders: 'Guard',
    shoulderWidth: 105,
    shoulderMount: 'Lamp',
    sleeve: 'Struts',
    arms: 101,
    armMount: 'Tube',
    gauntlet: 'Fluted',
    forearmMount: 'Armor',
    spine: 'Bellows',
    waistColor: '#554940',
    dorsal: 'Cooler',
    backMount: 'Vent',
    basin: 'Cradle',
    pelvisColor: '#66564c',
    quad: 'Guard',
    greave: 'Sabaton',
    shoe: 'Cleat',
    fingers: 'Knuckle',
    plating: 111,
    bevel: 78,
    metal: 46,
    polish: 70,
    dust: 67,
    wear: 58,
  },
  ceramic: {
    ...cream,
    width: 102,
    waistWidth: 102,
    quad: 'Streamline',
    gauntlet: 'Fluted',
    shoulderWidth: 119,
    span: 87,
  },
  tapered: {
    ...cream,
    frame: '#25252b',
    trim: '#c0c2bf',
    width: 85,
    depth: 88,
    head: 94,
    arms: 80,
    hips: 103,
    boots: 82,
    legs: 95,
    neck: 118,
    aerial: 'Single',
    helmet: 'Cutaway',
    torso: 'Arc',
    spine: 'Corset',
    quad: 'Streamline',
    shoe: 'Saber',
    span: 82,
    knee: 82,
    elbow: 81,
    dorsal: 'Vertebrae',
    waistWidth: 78,
    taper: 85,
    plating: 72,
    bevel: 119,
    calf: 94,
    ankle: 80,
    thighTaper: 86,
    cuff: 80,
    shoulderWidth: 86,
    breast: 137,
    jaw: 88,
    wear: 4,
    dust: 18,
  },
  reinforced: {
    aerial: 'Single',
    paint: '#676439',
    trim: '#7d7757',
    frame: '#282826',
    waistColor: '#4d4939',
    width: 130,
    arms: 126,
    depth: 130,
    legs: 128,
    hips: 126,
    boots: 130,
    head: 89,
    shoulders: 'Mantle',
    shoulderWidth: 118,
    span: 84,
    torso: 'Cuirass',
    dorsal: 'Intake',
    fingers: 'Knuckle',
    sleeve: 'Box',
    gauntlet: 'Gauntlet',
    greave: 'Bulwark',
    quad: 'Block',
    basin: 'Cradle',
    shoe: 'Cleat',
    plating: 138,
    bevel: 80,
    metal: 38,
    polish: 61,
    waistWidth: 115,
    calf: 108,
    taper: 112,
    cuff: 130,
    dust: 40,
    wear: 47,
    armMount: 'Tube',
    thighMount: 'Vent',
    forearmMount: 'Armor',
    backMount: 'Pipe',
  },
};
for (const [name, settings] of Object.entries(checks)) {
  test('fabricate ' + name + ' from individual parts', async ({ page }, info) => {
    test.setTimeout(110000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /shader|compil|WebGL/i.test(msg.text()))
        errors.push(msg.text());
    });
    await page.setViewportSize({ width: 1500, height: 990 });
    await page.goto('/?quality=high');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
    await expect(page.locator('#loading_overlay')).toBeHidden();
    await page.keyboard.press('KeyT');
    await page.getByText('Robot workshop', { exact: false }).click();
    const ui = page.locator('.workshop');
    await expect(ui.getByRole('group', { name: /presets/i })).toHaveCount(0);
    const rendered = () =>
      page.evaluate(() => (window as any).scene.getMeshByName('Terr-A chassis').metadata.frame);
    for (const [key, value] of Object.entries(settings)) {
      const mount = key.endsWith('Mount');
      const field = mount
        ? ui.locator('[data-part="' + key.slice(0, -5) + '"] [data-fit="' + value + '"]')
        : ui.locator('#terr-a-' + key);
      const section = field.locator('xpath=ancestor::details[1]');
      if (!(await section.evaluate((el) => (el as HTMLDetailsElement).open)))
        await section.locator('summary').click();
      if (mount) await field.click();
      else if (typeof value === 'number' || value.startsWith('#')) await field.fill(String(value));
      else await field.selectOption(value);
    }
    await expect.poll(rendered).toMatchObject(settings);
    await ui.getByRole('button', { name: 'Favorite', exact: true }).click();
    const clip = { x: 673, y: 8, width: 660, height: 982 };
    await ui.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForTimeout(650);
    await page.screenshot({ path: info.outputPath(name + '-front.png'), clip });
    await ui.getByRole('button', { name: 'Back', exact: true }).click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: info.outputPath(name + '-back.png'), clip });
    const layers = await page.evaluate(() =>
      (window as any).scene.meshes
        .filter((m: any) => m.parent?.name === 'Terr-A' && m.skeleton)
        .map((m: any) => ({ ready: m.material.isReady(m), triangles: m.getTotalIndices() / 3 }))
    );
    expect(layers).toHaveLength(6);
    expect(layers.every((l: { ready: boolean }) => l.ready)).toBe(true);
    expect(
      layers.reduce((sum: number, l: { triangles: number }) => sum + l.triangles, 0)
    ).toBeLessThan(45000);
    await ui.locator('#terr-a-paint').fill('#efface');
    await ui.getByRole('button', { name: /Load Terr-A/ }).click();
    await expect.poll(rendered).toMatchObject(settings);
    expect(errors).toEqual([]);
  });
}
