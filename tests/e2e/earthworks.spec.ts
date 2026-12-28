import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

// Isolated, synthetic, already-paid save fixtures. All fixture writes precede Play.
// Production-only: no source imports, debug placement, terrain setter, or authority writes after Play.
const PLAYER = 'earthworks-production-fixture',
  STORE = 'earthworks-storage',
  SITE = 'site_earthworks_replan';
const SPACING = 128 / 127;
type Point = { x: number; z: number };
type View = {
  home: Point & { y: number };
  focus: Point;
  reach: number;
  mode: string;
  drawnPoints: Point[];
  follow: { state: string; message: string; remaining: number };
  diagnostics: { samples: number; sampleLimit: number; plans: number; cpuMs: number };
};
type State = { items: any[]; production: any; ledger: any; buildings: any[]; heights: number[] };
const errors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ context, page, baseURL }, info) => {
  if (!baseURL) throw Error('Production URL required.');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  const failures: string[] = [];
  errors.set(page, failures);
  page.on('pageerror', (e) => failures.push(e.message));
  if (info.project.use.hasTouch) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await cdp.detach();
  }
});
test.afterEach(async ({ page }, info) => {
  await info.attach('page-errors.json', {
    body: JSON.stringify(errors.get(page)),
    contentType: 'application/json',
  });
  expect(errors.get(page)).toEqual([]);
});
async function fixture(
  page: Page,
  info: TestInfo,
  options: { fullPack?: boolean; storage?: boolean; worksite?: boolean } = {}
) {
  expect(page.url()).toBe('about:blank');
  await page.goto('/?quality=low');
  const untouched = await page.evaluate(async () => ({
    keys: Object.keys(localStorage),
    dbs: await indexedDB.databases(),
    spawned: !!(window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
  }));
  expect(untouched.keys).toEqual([]);
  expect(untouched.dbs).toEqual([]);
  expect(untouched.spawned).toBe(false);
  await page.evaluate(
    async ({ player, storageId, siteId, options }) => {
      const put = async (
        name: string,
        version: number,
        stores: string[],
        rows: { store: string; key?: string; value: any }[]
      ) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const r = indexedDB.open(name, version);
          r.onupgradeneeded = () =>
            stores.forEach((s) => {
              if (!r.result.objectStoreNames.contains(s))
                r.result.createObjectStore(
                  s,
                  s === 'placed-structures' ? { keyPath: 'id' } : undefined
                );
            });
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(stores, 'readwrite');
            rows.forEach((row) => {
              const s = tx.objectStore(row.store);
              if (row.key === undefined) s.put(row.value);
              else s.put(row.value, row.key);
            });
            tx.oncomplete = () => resolve();
            tx.onabort = tx.onerror = () => reject(tx.error);
          });
        } finally {
          db.close();
        }
      };
      localStorage.setItem('terraform_together_player_id', player);
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({
          position: { x: 64 / 18432, z: 64 / 9216 },
          timestamp: '2026-12-27T00:00:00.000Z',
        })
      );
      localStorage.setItem(
        'settings',
        JSON.stringify([
          { name: 'music', value: false },
          { name: 'sound', value: false },
          { name: 'dev_mode', value: false },
        ])
      );
      localStorage.setItem(
        'terraform-colony-v1',
        JSON.stringify({
          settlers: 0,
          residents: [],
          clock: 0,
          food: 0,
          arrival: 0,
          flights: {},
          nextResident: 1,
        })
      );
      const items = Array.from(
        { length: options.fullPack ? 81 : options.worksite ? 0 : 5 },
        (_, i) => ({
          id: options.fullPack ? 'iron' : 'regolith',
          name: options.fullPack ? 'Iron' : 'Regolith',
          quantity: options.fullPack ? 5 : 20,
          maxStackSize: options.fullPack ? 5 : 20,
          stackable: true,
          consumable: false,
          stackId: `fixture-${i}`,
          iconPath: `/resources/graphics/textures/items/${options.fullPack ? 'iron' : 'regolith'}.jpg`,
          position: { type: 'inventory', index: i },
        })
      );
      const production: any = {
          version: 1,
          units: {},
          groundSpent: {},
          groundCapacity: {},
          completed: {},
          hauled: 0,
        },
        buildings: any[] = [];
      // A seam-consistent synthetic flat district; mesh detail remains enabled.
      // The east/south/diagonal neighbors also own 0_0's terminal vertices during streaming.
      await put(
        'game-terrain',
        1,
        ['terrain-chunks'],
        Array.from({ length: 4 }, (_, i) => {
          const key = `${i % 2}_${Math.floor(i / 2)}`;
          return {
            store: 'terrain-chunks',
            key,
            value: {
              chunkId: key,
              width: 128,
              height: 128,
              baseGrid: new Float32Array(128 ** 2).fill(0.2),
              vertexData: [],
              resourceNodes: [],
              defaultVertexData: {
                nitrates: 0,
                nutrients: 0,
                moisture: 0,
                phosphates: 0,
                perchlorates: 0,
                fungusGrowth: 0,
                fertilizationStatus: 0,
                height: 0,
              },
              updatedAt: '2026-12-27T00:00:00.000Z',
            },
          };
        })
      );
      const height = (x: number, z: number) =>
        Math.fround(0.2) * 512 + (Math.sin(x * 0.01) * Math.cos(z * 0.01) + 1) * 2.5;
      const building = (
        id: string,
        blueprintId: string,
        x: number,
        z: number,
        y = height(x + 64, z + 64)
      ) => ({
        id,
        blueprintId,
        position: { x, y, z },
        globalPosition: { x: x + 64, y, z: z + 64 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: player,
      });
      if (options.storage) {
        buildings.push(building(storageId, 'storage_depot_01', 24, 0));
        production.units[storageId] = { stock: {}, batches: 0, progress: 0 };
      }
      if (options.worksite) {
        // Valid, paid Terr-B design with stale zero fill allowance. Saved target grade is
        // 1m above current ground; this models Ground changed without an in-game setter.
        const b = {
          ...building(siteId, 'replicator_01', 9, 0, height(73, 64) + 1),
          paidMaterials: { Regolith: 3 },
        };
        production.worksites = {
          [siteId]: { building: b, fill: 0, required: { regolith: 3 }, delivered: { regolith: 3 } },
        };
      }
      await put(
        'game-buildings',
        1,
        ['placed-structures'],
        buildings.map((value) => ({ store: 'placed-structures', value }))
      );
      await put(
        'game-inventory',
        3,
        ['player-inventories', 'polar-deposits'],
        [
          { store: 'player-inventories', key: player, value: items },
          { store: 'player-inventories', key: 'terraform-production-v1', value: production },
        ]
      );
    },
    { player: PLAYER, storageId: STORE, siteId: SITE, options }
  );
  await info.attach('fixture.json', {
    body: JSON.stringify({
      version: 'earthworks-save-v2',
      evidence:
        'pre-Play seam-consistent 2x2 flat DEM and seeded paid saves; no earned-payment claim',
      options,
    }),
    contentType: 'application/json',
  });
  await play(page);
  const renderer = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#canvas');
    const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
    const extension = gl?.getExtension('WEBGL_debug_renderer_info');
    const description: string | null =
      extension && gl ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : null;
    return {
      description,
      webgl: gl?.getParameter(gl.VERSION) ?? null,
      kind: !description
        ? 'unknown'
        : /swiftshader|llvmpipe|software|microsoft basic render/i.test(description)
          ? 'software'
          : 'hardware',
    };
  });
  await info.attach('renderer.json', {
    body: JSON.stringify({
      ...renderer,
      pageCpuRate: 1,
      workerCpuScope: 'not modified',
      gpuThrottle: 'none',
      physicalDeviceClaim: false,
    }),
    contentType: 'application/json',
  });
  if (process.env.EARTHWORKS_EXPECT_HARDWARE === '1') {
    expect(renderer.webgl).toBeTruthy();
    expect(renderer.kind).toBe('hardware');
  }
}
async function play(page: Page) {
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => {
    const s = (window as any).__GAME_DEBUG__?.getState();
    return s?.isPlayerSpawned && !s.isWorldLoading && s.loadedChunkCount > 0;
  });
  await expect(page.locator('#loading_overlay')).toBeHidden();
}
async function openTerrain(page: Page) {
  if (!(await page.getByTestId('world-build-view').isVisible())) {
    await page.locator('#canvas').focus();
    await page.keyboard.press('n');
  }
  await expect(page.getByTestId('world-build-view')).toHaveAttribute('data-camera', 'drone');
  await page
    .getByTestId('world-build-view')
    .getByRole('button', { name: 'Terrain', exact: true })
    .click();
  await expect(page.getByTestId('earthworks-panel')).toBeVisible();
  await page.waitForFunction(
    () => !!(document.querySelector('[data-testid="world-ground"]') as any)?.earthworkView
  );
}
async function view(page: Page): Promise<View> {
  return page.getByTestId('world-ground').evaluate((el) => (el as any).earthworkView.snapshot());
}
async function clickPoint(page: Page, point: Point) {
  const p = await page.getByTestId('world-ground').evaluate((el, point) => {
    const p = (el as any).earthworkView.project(point),
      r = el.getBoundingClientRect();
    if (!p || p.display === 'none') return null;
    const x = r.left + parseFloat(p.left),
      y = r.top + parseFloat(p.top),
      hit = document.elementFromPoint(x, y);
    return { x, y, clear: !!hit && (hit === el || el.contains(hit)), hit: hit?.tagName };
  }, point);
  expect(p, 'Real camera projection of requested terrain').not.toBeNull();
  if (!p) throw Error('Requested terrain point is outside the real camera viewport.');
  expect(p.clear, `Point occluded by ${p.hit}`).toBe(true);
  if (test.info().project.use.hasTouch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}
async function outline(page: Page) {
  const toggle = page.getByTestId('drone-follow-toggle');
  if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
  await page.getByRole('button', { name: 'Center on player', exact: true }).click();
  const h = (await view(page)).home,
    points = [
      { x: h.x - 10, z: h.z - 4 },
      { x: h.x + 10, z: h.z - 4 },
      { x: h.x + 10, z: h.z + 4 },
      { x: h.x - 10, z: h.z + 4 },
    ];
  const minimize = page.getByRole('button', { name: 'Minimize site tools', exact: true });
  if (await minimize.isVisible()) await minimize.click();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  for (const p of points) await clickPoint(page, p);
  const show = page.getByRole('button', { name: 'Show site tools', exact: true });
  if (await show.isVisible()) await show.click();
  const actual = (await view(page)).drawnPoints;
  expect(actual).toHaveLength(4);
  expect(Math.max(...actual.map((p) => p.x)) - Math.min(...actual.map((p) => p.x))).toBeGreaterThan(
    18
  );
  for (const p of actual) expect(Math.hypot(p.x - h.x, p.z - h.z) + 1.25).toBeLessThan(14);
  await page
    .getByTestId('earthworks-panel')
    .getByRole('button', { name: 'Close outline', exact: true })
    .click();
}
async function state(page: Page): Promise<State> {
  return page.evaluate(async (player) => {
    const read = async (name: string, store: string) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name);
        r.onupgradeneeded = () => r.transaction?.abort();
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      try {
        return await new Promise<{ keys: IDBValidKey[]; values: any[] }>((resolve, reject) => {
          const tx = db.transaction(store),
            s = tx.objectStore(store),
            keys = s.getAllKeys(),
            values = s.getAll();
          tx.oncomplete = () => resolve({ keys: keys.result, values: values.result });
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    };
    const inventory = await read('game-inventory', 'player-inventories'),
      buildings = await read('game-buildings', 'placed-structures');
    const get = (key: string) => inventory.values[inventory.keys.indexOf(key)];
    const positions = (window as any).terrainManager.loadedChunks.get('0_0').getMutablePositions();
    return {
      items: get(player),
      production: get('terraform-production-v1'),
      ledger: get('terraform-earthworks-v1') ?? { version: 1, carry: {}, pending: null },
      buildings: buildings.values,
      heights: Array.from({ length: 128 ** 2 }, (_, i) => positions[i * 3 + 1]) as number[],
    };
  }, PLAYER);
}
function quantity(s: State) {
  return (
    s.items.filter((i) => i.id === 'regolith').reduce((n, i) => n + i.quantity, 0) +
    Object.values(s.production.units).reduce<number>((n, u: any) => n + (u.stock?.regolith ?? 0), 0)
  );
}
function carry(s: State) {
  return s.ledger.carry[PLAYER] ?? 0;
}
function volume(a: State, b: State) {
  expect(a.heights).toHaveLength(128 ** 2);
  expect(b.heights.every(Number.isFinite)).toBe(true);
  return a.heights.reduce((sum, h, i) => sum + (h - b.heights[i]) * SPACING ** 2, 0);
}
function conserve(a: State, b: State) {
  expect(b.ledger.pending).toBeNull();
  expect(
    Math.abs(volume(a, b) - ((quantity(b) - quantity(a)) * 4 + carry(b) - carry(a)))
  ).toBeLessThan(1e-6);
  expect(carry(b)).toBeGreaterThanOrEqual(0);
  expect(carry(b)).toBeLessThan(4);
}
async function operation(page: Page, name: 'Lower' | 'Raise') {
  const panel = page.getByTestId('earthworks-panel');
  await panel.getByRole('button', { name, exact: true }).click();
  await panel.getByRole('spinbutton', { name: 'Terrain height change' }).fill('0.25');
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await expect(panel.getByTestId('apply-earthworks')).toBeEnabled();
}
async function apply(page: Page, before: State) {
  await page.getByTestId('apply-earthworks').click();
  await expect
    .poll(async () => (await state(page)).heights.some((h, i) => h !== before.heights[i]))
    .toBe(true);
  await expect(page.getByTestId('earthworks-panel')).toHaveAttribute('aria-busy', 'false');
  const after = await state(page);
  conserve(before, after);
  return after;
}
async function reload(page: Page) {
  await page.reload();
  await play(page);
}

test('wide natural outline: Lower → Raise conserves soil and survives durable reload', async ({
  page,
}, info) => {
  await fixture(page, info);
  await openTerrain(page);
  await outline(page);
  const initial = await state(page);
  await operation(page, 'Lower');
  const lower = await apply(page, initial);
  expect(volume(initial, lower)).toBeGreaterThan(1);
  expect(quantity(lower)).toBeGreaterThan(quantity(initial));
  await page.screenshot({ path: info.outputPath('wide-natural-cut.png') });
  await operation(page, 'Raise');
  const restored = await apply(page, lower);
  expect(restored.heights).toEqual(initial.heights);
  expect(quantity(restored)).toBe(quantity(initial));
  expect(carry(restored)).toBeCloseTo(carry(initial), 9);
  await reload(page);
  const loaded = await state(page);
  expect(loaded.heights).toEqual(restored.heights);
  expect(loaded.items).toEqual(restored.items);
  expect(loaded.ledger).toEqual(restored.ledger);
  await info.attach('conservation.json', {
    body: JSON.stringify({
      initial: { units: quantity(initial), carry: carry(initial) },
      cut: { volume: volume(initial, lower), units: quantity(lower), carry: carry(lower) },
      restored: { units: quantity(restored), carry: carry(restored) },
    }),
    contentType: 'application/json',
  });
});

test('full pack rejects a cut unchanged, then eligible nearby storage accepts its entire yield', async ({
  page,
}, info) => {
  await fixture(page, info, { fullPack: true, storage: true });
  await openTerrain(page);
  await outline(page);
  const panel = page.getByTestId('earthworks-panel');
  await panel.getByLabel('Nearby storage · 300 m', { exact: true }).uncheck();
  await panel.getByRole('button', { name: 'Lower', exact: true }).click();
  await panel.getByRole('spinbutton', { name: 'Terrain height change' }).fill('0.25');
  await expect(panel.getByTestId('earthworks-quote').getByRole('alert')).toContainText(
    /hold|capacity|full|storage|pack/i
  );
  await expect(panel.getByTestId('apply-earthworks')).toBeDisabled();
  const initial = await state(page);
  expect(initial.items).toHaveLength(81);
  await page.waitForTimeout(400);
  const rejected = await state(page);
  expect(rejected.heights).toEqual(initial.heights);
  expect(rejected.items).toEqual(initial.items);
  expect(rejected.ledger).toEqual(initial.ledger);
  expect(rejected.production.units).toEqual(initial.production.units);
  await panel.getByLabel('Nearby storage · 300 m', { exact: true }).check();
  await expect(panel.getByTestId('apply-earthworks')).toBeEnabled();
  const accepted = await apply(page, initial);
  expect(accepted.items).toEqual(initial.items);
  expect(accepted.production.units[STORE].stock.regolith).toBeGreaterThan(0);
  await reload(page);
  const loaded = await state(page);
  expect(loaded.heights).toEqual(accepted.heights);
  expect(loaded.production.units[STORE].stock).toEqual(accepted.production.units[STORE].stock);
  expect(loaded.ledger).toEqual(accepted.ledger);
});

test('real camera pan guides the physical body, and Follow off stops it without teleporting', async ({
  page,
}, info) => {
  await fixture(page, info);
  await openTerrain(page);
  const toggle = page.getByTestId('drone-follow-toggle');
  const layout = await toggle.evaluate((button) => {
    const box = button.getBoundingClientRect();
    return {
      left: box.left,
      right: box.right,
      width: box.width,
      height: box.height,
      clientWidth: button.clientWidth,
      scrollWidth: button.scrollWidth,
      viewport: innerWidth,
    };
  });
  expect(layout.left).toBeGreaterThanOrEqual(0);
  expect(layout.right).toBeLessThanOrEqual(layout.viewport);
  expect(layout.width).toBeGreaterThanOrEqual(44);
  expect(layout.height).toBeGreaterThanOrEqual(44);
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
  if ((await toggle.getAttribute('aria-pressed')) === 'true') await toggle.click();
  const minimize = page.getByRole('button', { name: 'Minimize site tools', exact: true });
  if (await minimize.isVisible()) await minimize.click();
  await page.getByRole('button', { name: 'Pan', exact: true }).click();
  const start = await view(page);
  const clear = await page.getByTestId('world-ground').evaluate((el) => {
    for (let y = 240; y < innerHeight - 170; y += 60)
      for (let x = 100; x < innerWidth - 165; x += 60) {
        if (
          document.elementFromPoint(x, y) === el &&
          document.elementFromPoint(x + 75, y + 45) === el
        )
          return { x, y };
      }
    return null;
  });
  expect(clear).not.toBeNull();
  if (!clear) throw Error('No uncovered terrain drag corridor in this viewport.');
  for (
    let i = 0;
    i < 8 &&
    Math.hypot(
      (await view(page)).focus.x - start.home.x,
      (await view(page)).focus.z - start.home.z
    ) < 19;
    i++
  ) {
    const a = clear,
      b = { x: a.x + 75, y: a.y + 45 };
    if (info.project.use.hasTouch) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ id: 1, ...a }],
      });
      for (let s = 1; s <= 8; s++)
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ id: 1, x: a.x + ((b.x - a.x) * s) / 8, y: a.y + ((b.y - a.y) * s) / 8 }],
        });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
    }
  }
  const panned = await view(page);
  expect(
    Math.hypot(panned.focus.x - start.focus.x, panned.focus.z - start.focus.z)
  ).toBeGreaterThan(14);
  expect(Math.hypot(panned.home.x - start.home.x, panned.home.z - start.home.z)).toBeLessThan(0.25);
  await toggle.click();
  const samples: { at: number; value: View }[] = [];
  for (let i = 0; i < 40; i++) {
    samples.push({ at: Date.now(), value: await view(page) });
    await page.waitForTimeout(100);
  }
  expect(samples.some((s) => s.value.follow.state === 'following')).toBe(true);
  const end = samples[samples.length - 1].value;
  expect(Math.hypot(end.home.x - panned.home.x, end.home.z - panned.home.z)).toBeGreaterThan(0.25);
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i];
    expect(
      Math.hypot(b.value.home.x - a.value.home.x, b.value.home.z - a.value.home.z)
    ).toBeLessThan(((b.at - a.at) / 1000) * 10 + 0.5);
  }
  expect(end.diagnostics.samples).toBeLessThanOrEqual(end.diagnostics.sampleLimit);
  await toggle.click();
  await page.waitForTimeout(500);
  const paused = await view(page);
  await page.waitForTimeout(800);
  const stopped = await view(page);
  expect(stopped.follow.state).toBe('paused');
  expect(Math.hypot(stopped.home.x - paused.home.x, stopped.home.z - paused.home.z)).toBeLessThan(
    0.25
  );
  await info.attach('follow-samples.json', {
    body: JSON.stringify({ start, panned, samples, paused, stopped }),
    contentType: 'application/json',
  });
  await page.screenshot({ path: info.outputPath('physical-follow-paused.png') });
});

test('selected Ground changed worksite requotes explicitly without erasing paid deliveries', async ({
  page,
}, info) => {
  await fixture(page, info, { worksite: true });
  await openTerrain(page);
  const initial = await state(page),
    old = initial.production.worksites[SITE];
  await page
    .getByTestId('world-build-view')
    .getByRole('button', { name: 'Manage', exact: true })
    .click();
  await page.getByTestId('world-build-view').locator(`[data-worksite="${SITE}"]`).click();
  const tracker = page.getByTestId('supply-tracker');
  await expect(tracker).toBeVisible();
  await expect(tracker).toContainText('Ground changed');
  const recovery = tracker.getByTestId('worksite-replan');
  await recovery.getByRole('button', { name: /Requote earthworks for/ }).click();
  await expect(recovery).toContainText('Existing deliveries stay credited.');
  const text = await recovery.getByRole('status').innerText(),
    extra = Number(text.match(/Additional requirement:\s*(\d+)/)?.[1]);
  expect(extra).toBeGreaterThan(0);
  const reviewed = await state(page);
  expect(reviewed.production.worksites[SITE]).toEqual(old);
  expect(reviewed.items).toEqual(initial.items);
  await page.screenshot({ path: info.outputPath('selected-worksite-requote.png') });
  await recovery
    .getByRole('button', { name: `Request ${extra} additional Regolith`, exact: true })
    .click();
  await expect
    .poll(async () => (await state(page)).production.worksites[SITE].required.regolith)
    .toBe(old.required.regolith + extra);
  const changed = await state(page),
    site = changed.production.worksites[SITE];
  expect(site.delivered).toEqual(old.delivered);
  expect(site.building).toEqual(old.building);
  expect(site.fill).toBe(extra);
  expect(changed.items).toEqual(initial.items);
  expect(changed.heights).toEqual(initial.heights);
  expect(changed.buildings.find((b) => b.id === SITE)).toBeUndefined();
  await reload(page);
  const loaded = await state(page);
  expect(loaded.production.worksites[SITE]).toEqual(site);
  expect(loaded.heights).toEqual(changed.heights);
  expect(loaded.items).toEqual(changed.items);
});
