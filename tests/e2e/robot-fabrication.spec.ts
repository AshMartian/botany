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
// Reach both exterior styles and a color-separated service head using only
// ordinary workshop inputs. These recipes live exclusively in this test.
checks.smooth = {
  ...checks.tapered,
  helmet: 'Kestrel',
  temples: 'Flush',
  aerial: 'Flush',
  sight: 104,
  eyeGap: 108,
  spine: 'Shell',
  basin: 'Smooth',
  hipDepth: 106,
  hipRise: 94,
  hips: 109,
  quad: 'Seamless',
  waistWidth: 86,
  legs: 94,
  head_light: '#51e3ff',
  glass: '#081123',
  titanium: '#748795',
  pelvis_trim: '#85bbcd',
};
checks.armored = {
  ...checks.reinforced,
  helmet: 'Bunker',
  temples: 'Filters',
  optics: 'Pixels',
  aerial: 'Dual',
  aerialHeight: 116,
  backMount: 'Manifold',
  backShift: 68,
  backSlide: 42,
  backScale: 117,
  back_fitting: '#be7741',
  head_glass: '#100f12',
  head_light: '#ffa541',
};
checks.survey = {
  ...checks.ceramic,
  paint: '#4c7a86',
  trim: '#e5dabb',
  helmet: 'Survey',
  temples: 'Fins',
  optics: 'Orbit',
  head_trim: '#d99049',
  head_frame: '#141e27',
  head_titanium: '#cfa369',
  head_light: '#99ffff',
  shoulderMount: 'Loop',
  shoulderSlide: 36,
  shoulderShift: -42,
  shoulder_fitting: '#ea9448',
  backMount: 'Pipe',
  backShift: -50,
  backSlide: 18,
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
      if (
        (await section.count()) &&
        !(await section.evaluate((el) => (el as HTMLDetailsElement).open))
      )
        await ui.locator('[data-edit="' + (await section.getAttribute('data-part')) + '"]').click();
      if (mount) await field.click();
      else if (typeof value === 'number' || value.startsWith('#')) await field.fill(String(value));
      else await field.selectOption(value);
    }
    await expect.poll(rendered).toMatchObject(settings);
    await ui.getByRole('button', { name: 'Favorite', exact: true }).click();
    const clip = { x: 673, y: 8, width: 660, height: 982 };
    await ui.getByRole('button', { name: 'Zoom in' }).click();
    await page.waitForTimeout(650);
    // A ready material can still belong to a culled layer. Track actual
    // submissions across the camera turn, including the dark joint frame.
    await page.evaluate(() => {
      const scene = (window as any).scene;
      const parts = scene.meshes.filter((m: any) => m.parent?.name === 'Terr-A' && m.skeleton);
      const drawn = new Set<string>();
      const audit = { frames: 0, missing: [] as string[] };
      (window as any).turnAudit = audit;
      for (const m of parts) m.onAfterRenderObservable.add(() => drawn.add(m.name));
      scene.onAfterRenderObservable.add(() => {
        audit.frames++;
        for (const m of parts)
          if (!drawn.has(m.name) && !audit.missing.includes(m.name)) audit.missing.push(m.name);
        drawn.clear();
      });
    });
    // Draw callbacks cannot detect lost GPU work. Capture the composited
    // player before decoding anything. Per-draw WebGL queries can hide the
    // intermittent failure by forcing separate submissions.
    async function checkShell(view: string) {
      if (name !== 'armored' && name !== 'smooth') return;
      const frames: Buffer[] = [];
      for (let i = 0; i < 19; i++) {
        frames.push(
          await page.screenshot({
            type: 'jpeg',
            quality: 83,
            clip: { x: 815, y: 175, width: 380, height: 672 },
          })
        );
      }
      const changes = await page.evaluate(
        async (images) => {
          const canvas = document.createElement('canvas');
          canvas.width = 95;
          canvas.height = 168;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) throw Error('Missing image decoder');
          const samples: Uint8ClampedArray[] = [];
          for (const image of images) {
            const bytes = Uint8Array.from(atob(image), (char) => char.charCodeAt(0));
            const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            samples.push(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
          }
          // The temporal median ignores a single bad baseline shot. Allow
          // idle breathing and moving highlights near the contour.
          const pixels = canvas.width * canvas.height;
          const outliers = samples.map(() => 0);
          for (let i = 0; i < pixels; i++) {
            const median = [0, 1, 2].map(
              (c) =>
                samples.map((frame) => frame[4 * i + c]).sort((a, b) => a - b)[
                  Math.floor(samples.length / 2)
                ]
            );
            for (let j = 0; j < samples.length; j++) {
              if (median.some((value, c) => Math.abs(value - samples[j][4 * i + c]) > 48))
                outliers[j]++;
            }
          }
          return outliers.map((n) => n / pixels);
        },
        frames.map((frame) => frame.toString('base64'))
      );
      const worst = Math.max(...changes);
      if (worst > 0.075)
        await info.attach(view + ' shell outlier', {
          body: frames[changes.indexOf(worst)],
          contentType: 'image/jpeg',
        });
      expect(worst, name + ' ' + view + ' changed area').toBeLessThanOrEqual(0.075);
    }
    await page.screenshot({ path: info.outputPath(name + '-front.png'), clip });
    await checkShell('front');
    await ui.getByRole('button', { name: 'Back', exact: true }).click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: info.outputPath(name + '-back.png'), clip });
    await checkShell('back');
    if (['smooth', 'armored', 'survey'].includes(name)) {
      await ui.getByRole('button', { name: 'Side', exact: true }).click();
      await page.waitForTimeout(850);
      await page.screenshot({ path: info.outputPath(name + '-side.png'), clip });
      await checkShell('side');
    }
    const turn = await page.evaluate(() => (window as any).turnAudit);
    expect(turn.frames).toBeGreaterThan(1);
    expect(turn.missing).toEqual([]);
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
