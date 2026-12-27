/** Local WebGL stress test. Uses a fresh browser profile, streamed heightfields and the game's own save loader. */
import { factoryDistrict, measureDistrict } from './factory-district.mjs';
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';

const url = new URL(process.argv[2] || 'http://localhost:5173');
assert(['localhost', '127.0.0.1'].includes(url.hostname));
const out = path.resolve(process.argv[3] || 'test-results/mature-colony');
await mkdir(out, { recursive: true });
const quality = process.env.QUALITY || 'high';
url.searchParams.set('quality', quality);
const mode = process.argv[4] || 'colony';
assert(['city', 'colony', 'ridge', 'canyon', 'procedural', 'contact', 'polar', 'plains'].includes(mode));
const fallback = mode === 'procedural' || mode === 'contact';
const settled = mode === 'colony' || mode === 'city';
const field = mode === 'city' && process.env.FIELD_REVIEW === '1';
const recover = field && process.env.FIELD_RECOVERY === '1';
// The survey origin lies exactly on a four-way tile corner. Keep both spawns
// inside the same streaming ring for the disconnected restore test.
const origin = settled
  ? (recover ? [3720, 3720] : [3712, 3712])
  : mode === 'ridge'
    ? [19 * 128 + 64, 29 * 128 + 64]
    : mode === 'canyon'
      ? [45 * 128 + 64, 40 * 128 + 64]
      : mode === 'polar'
        ? [60 * 128 + 64, 3 * 128 + 64]
        : mode === 'plains'
          ? [3712, 3712]
          : [9074, 4929];
const playerId = 'survey-256';
const stress = mode === 'city' && process.env.FACTORY_DISTRICT === '1';
const fieldTimings = field && process.env.FIELD_TIMINGS === '1';
const width = field ? Number(process.env.FIELD_WIDTH || 1280) : 1280;
assert(width >= 640 && width <= 4096 && width % 16 === 0);
const angle = process.env.FIELD_VULKAN === '1'
  ? ['--use-angle=vulkan', '--enable-gpu', '--enable-features=Vulkan', '--disable-vulkan-surface']
  : ['--use-angle=gl'];
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
  args: ['--use-gl=angle', ...angle, '--enable-webgl', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage(
  recover
    ? { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true }
    : { viewport: { width, height: width * 9 / 16 } }
);
let recovery;

const audit = field || (mode === 'city' && process.env.SURFACE_AUDIT === '1');
// A fresh browser profile with a fixed weather phase. Time for gameplay keeps advancing.
if (audit || process.env.FIXED_SUN === '1')
  await page.addInitScript(() => {
    const start = Date.now;
    const epoch = start();
    const day = Math.floor(epoch / 86400000) * 86400000;
    window.surveyWeatherTime = 3105000;
    Date.now = () => day + window.surveyWeatherTime + start() - epoch;
  });
const errors = [],
  misses = [];
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.error(e.message.slice(0, 250));
});
page.on('console', (m) => {
  const s = m.text();
  if (/Heightmap fetch unavailable/.test(s)) misses.push(s.slice(0, 120));
  if (
    m.type() === 'error' &&
    /shader|compile|webgl|invalid_operation|spawning building|error loading/i.test(s)
  ) {
    errors.push(s.slice(0, 300));
    console.error(s.slice(0, 200));
  }
});
const ready = async () => {
  await page.locator('.play .button').first().click({ timeout: 90000 });
  await page.waitForFunction(
    () => {
      const st = window.__GAME_DEBUG__?.getState();
      return st?.isPlayerSpawned && !st.isWorldLoading && st.loadedChunkCount > 0;
    },
    null,
    { timeout: 420000 }
  );
};
function districts() {
  const buildings = [];
  const residential = [
    'wind_turbine',
    'solar_array',
    'water_extractor',
    'wind_turbine',
    'habitat_dome',
    'hydroponics',
    'water_tank',
    'habitat_dome',
    'habitat_dome',
    'moss_seeder',
    'hydroponics',
    'habitat_dome',
    'solar_array',
    'commons',
    'power_pylon',
    'solar_array',
  ];
  const industrial = [
    'wind_turbine',
    'wind_turbine',
    'wind_turbine',
    'wind_turbine',
    'solar_array',
    'solar_array',
    'solar_array',
    'solar_array',
    'water_extractor',
    'storage_depot',
    'water_tank',
    'replicator',
    'excavator',
    'rover_pad',
    'hauler',
    'landing_pad',
  ];
  for (let block = 0; block < 16; block++) {
    const col = block % 4,
      row = Math.floor(block / 4);
    const scheme = [0, 12, 15].includes(block) ? industrial : residential;
    for (let i = 0; i < 16; i++) {
      const u = i % 4,
        v = Math.floor(i / 4);
      const type = scheme[i],
        left = col % 2 === 0,
        top = row % 2 === 0;
      const x =
        (mode === 'city' && [5, 6, 9, 10].includes(block) ? (col === 1 ? -72 : 72) : 0) +
        (col - 1.5) * 36 +
        (u - 1.5) * 7.8 * (left ? 1 : -1);
      const z = (row - 1.5) * 36 + (v - 1.5) * 7.8 * (top ? 1 : -1);
      const yaw =
        type === 'habitat_dome'
          ? ((u === 0 ? 1 : -1) * (left ? 1 : -1) * Math.PI) / 2
          : top
            ? 0
            : Math.PI;
      buildings.push({
        id: 'district-' + String(block).padStart(2, '0') + '-' + String(i).padStart(2, '0'),
        blueprintId: type + '_01',
        anchorVersion: 2,
        position: { x, z },
        rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
        placedByPlayerId: playerId,
        ...(type === 'moss_seeder' ? { irrigatedLitres: 2 } : {}),
      });
    }
  }
  if (mode === 'city') {
    const plan = [
      'mycelium_dome',
      'industrial_factory',
      'mycelium_dome',
      'residential_tower',
      'residential_tower',
      'industrial_factory',
      'residential_tower',
      'mycelium_dome',
      'residential_tower',
      'residential_tower',
      'residential_tower',
      'industrial_factory',
    ];
    for (let i = 0; i < plan.length; i++) {
      const x = [-32, -11, 11, 32][i % 4],
        z = [-26, 0, 26][Math.floor(i / 4)];
      buildings.push({
        id: 'core-' + i,
        blueprintId: plan[i] + '_01',
        ...(i === 5 && process.env.EQUIPMENT === 'bays' ? { factoryLayout: 1 } : {}),
        anchorVersion: 2,
        position: { x, z },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: playerId,
      });
    }
  }
  if (mode === 'city' && process.env.FACTORY_RUN === '1') {
    for (let i = 0; i < 2; i++) buildings[i].position = { x: i ? -4 : -18, z: 14 };
  }
  return buildings;
}
async function install() {
  const rows = districts();
  const district = stress ? factoryDistrict(rows, playerId) : undefined;
  await page.waitForFunction(
    (rows) =>
      rows.every(({ position: p }) =>
        Number.isFinite(window.terrainManager.sampleHeightAtEngine(p.x, p.z)?.y)
      ),
    rows,
    { timeout: 60000 }
  );
  await page.evaluate(
    async ({ rows, origin, district }) => {
      const occupants = [],
        stored = {};
      for (const row of rows) {
        const p = row.position;
        p.y = window.terrainManager.sampleHeightAtEngine(p.x, p.z).y;
        row.globalPosition = { x: p.x + origin[0], z: p.z + origin[1], y: p.y };
        if (row.blueprintId === 'habitat_dome_01' || row.blueprintId === 'residential_tower_01')
          for (let bed = 0; bed < 4; bed++)
            occupants.push({
              id: occupants.length + 1,
              bed,
              home: row.id,
              role: bed % 2 ? 'operate' : 'tend',
            });
        if (row.blueprintId === 'water_tank_01') stored[row.id] = 24;
      }
      const db = await new Promise((ok, no) => {
        const req = indexedDB.open('game-buildings', 1);
        req.onsuccess = () => ok(req.result);
        req.onerror = () => no(req.error);
      });
      try {
        await new Promise((ok, no) => {
          const tx = db.transaction('placed-structures', 'readwrite');
          for (const b of rows) tx.objectStore('placed-structures').add(b);
          tx.oncomplete = ok;
          tx.onabort = () => no(tx.error);
        });
      } finally {
        db.close();
      }
      if (rows.length > 256) {
        const inv = await new Promise((ok, no) => {
          const req = indexedDB.open('game-inventory');
          req.onsuccess = () => ok(req.result);
          req.onerror = () => no(req.error);
        });
        try {
          await new Promise((ok, no) => {
            const tx = inv.transaction('player-inventories', 'readwrite');
            tx.objectStore('player-inventories').put(
              {
                version: 1,
                lines: district?.lines,
                units: {
                  ...district?.units,
                  [rows.some((row) => row.id === 'core-5' && row.factoryLayout)
                    ? 'core-1'
                    : 'core-5']: {
                    stock: { regolith: 100 },
                    recipeId: 'refine_iron',
                    batches: 8,
                    progress: 0,
                  },
                },
                groundSpent: {},
                groundCapacity: {},
                completed: {},
                hauled: 0,
                flightDeck: { fuel: 60, dispatch: true, flights: 0 },
              },
              'terraform-production-v1'
            );
            tx.oncomplete = ok;
            tx.onabort = () => no(tx.error);
          });
        } finally {
          inv.close();
        }
      }
      sessionStorage.setItem(
        'survey-colony',
        JSON.stringify({
          ...JSON.parse(localStorage.getItem('terraform-colony-v1') || '{}'),
          xp: 500,
          clock: 7,
          food: rows.length > 256 ? 150 : 24,
          settlers: occupants.length,
          nextResident: occupants.length + 1,
          residents: occupants,
          stored,
          waterFrame: { version: 1, origin: { x: origin[0], z: origin[1] } },
        })
      );
    },
    { rows, origin, district }
  );
  await page.addInitScript(() => {
    const value = sessionStorage.getItem('survey-colony');
    if (value) {
      localStorage.setItem('terraform-colony-v1', value);
      sessionStorage.removeItem('survey-colony');
    }
  });
  await recovery?.disconnect(rows);
  const time = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready();
  await page.waitForFunction(
    (total) =>
      new Set(
        scene.transformNodes.filter((n) => n.metadata?.buildingId).map((n) => n.metadata.buildingId)
      ).size >= total,
    rows.length,
    { timeout: 150000 }
  );
  console.log(
    'restore ms',
    Date.now() - time,
    await page.evaluate(() => JSON.parse(localStorage.getItem('terraform-colony-v1')).settlers)
  );
}
async function walkThroughAirlock() {
  // Move the real foot collider into sensor range and cross the open door.
  await page.evaluate(() => {
    const foot = scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
    foot.position.set(-11, terrainManager.sampleHeightAtEngine(-11, 8).y + 1.2, 8);
    foot.computeWorldMatrix(true);
  });
  await pose([-8.85, 2.3, 12.7], [-11, 1.55, 5.1], 0.95);
  await capture('airlock', false);
  const door = await page.evaluate(async () => {
    const foot = scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
    const hatch = scene.meshes.find(
      (m) => m.metadata?.buildingId === 'core-5' && m.metadata.airlockDoor
    );
    const opening = Math.abs(hatch.parent.position.x);
    const neighbors = scene.meshes.filter(
      (m) => m.metadata?.airlockDoor && m.metadata.buildingId !== 'core-5'
    );
    const otherOpen = neighbors.some((m) => Math.abs(m.parent.position.x) > 0.001);
    const shared = neighbors.filter(
      (m) => m.sourceMesh && m.sourceMesh === hatch.sourceMesh
    ).length;
    const step = foot.position.clone().set(0, 0, -0.14);
    for (let i = 0; i < 44; i++) {
      foot.moveWithCollisions(step);
      await new Promise(requestAnimationFrame);
    }
    return { opening, position: foot.position.asArray(), shared, otherOpen };
  });
  console.log('airlock', door);
  await writeFile(path.join(out, 'airlock-test.json'), JSON.stringify(door, null, 2));
  assert(door.opening > 1.4 && door.position[2] < 4);
  assert(door.shared === 8 && !door.otherOpen, 'Expected eight independent neighboring hatches');
}

// Use the restored buildings' own coordinate systems. This keeps cameras aligned
// if the city fixture is moved, rotated or placed on another terrain patch.
async function inspectEquipment(reference) {
  async function inside(id, eye, target, fov) {
    const points = await page.evaluate(
      ({ id, eye, target }) => {
        const s = window.scene;
        const root = s.transformNodes.find((n) => n.metadata?.buildingId === id);
        if (!root) throw Error('Missing site ' + id);
        const V = s.activeCamera.position.constructor;
        const origin = window.terrainManager.sampleHeightAtEngine(0, 0).y;
        const world = root.computeWorldMatrix(true);
        return [eye, target].map((a) => {
          const v = V.TransformCoordinates(V.FromArray(a), world);
          return [v.x, v.y - origin, v.z];
        });
      },
      { id, eye, target }
    );
    await pose(...points, fov);
  }
  await inside('core-5', [0.5, 1.61, 8.79], [0, 1.56, 5.4], 1.02);
  await capture('hatch', false);
  await inside('core-5', [0, 1.74, 4.8], [0, 1.84, -1.8], 1.04);
  await capture('production-line', false);
  if (process.env.EQUIPMENT === 'bays') {
    // Leave the city, shell and camera unchanged across the fitting operation.
    await inside('core-5', [0, 2.36, 4.92], [0, 1.54, -1.82], 1.17);
    await capture('empty', false);
    const overview = await page.evaluate(async () => {
      const site = 'core-5';
      const { useInventoryStore } = await import('/src/stores/inventoryStore.ts');
      const { useProductionStore } = await import('/src/stores/productionStore.ts');
      const { productionItem } = await import('/src/models/machines/Production.ts');
      const inventory = useInventoryStore(),
        production = useProductionStore();
      const cells = () =>
        window.scene.transformNodes.filter(
          (n) => n.metadata?.buildingId === site && n.metadata?.factoryBay != null
        );
      if (cells().length) throw Error('Expected a vacant factory floor');
      for (const [id, qty] of Object.entries({ iron: 16, wire: 10, silicon_wafer: 2 })) {
        if ((await inventory.addItem(inventory.currentPlayerId, productionItem(id, qty))) !== qty)
          throw Error('Could not fund ' + id);
      }
      const layout = ['press', 'mill', 'assembler', 'assembler', 'mill', 'press'];
      for (const [i, kind] of layout.entries())
        if (!(await production.installBay(site, i, kind))) throw Error(production.message);
      return cells().map((cell) => ({
        kind: cell.metadata.kind,
        bay: cell.metadata.factoryBay,
        batches: cell.getChildMeshes().length,
        collision: cell
          .getChildMeshes()
          .every((m) => m.checkCollisions && m.isPickable && m.receiveShadows),
      }));
    });
    assert.equal(overview.length, 6);
    assert(overview.every((c) => c.collision && c.batches <= 7));
    await writeFile(path.join(out, 'bays.json'), JSON.stringify(overview, null, 2));
    await page.waitForTimeout(2500);
    await capture('fitted');
    if (process.env.FACTORY_RUN === '1') {
      // Same coupled city simulation, six installed workcells. Harness supplies
      // starting materials and a live cable. Orders and belts use player actions.
      await page.evaluate(async () => {
        const { useProductionStore } = await import('/src/stores/productionStore.ts');
        const { useInventoryStore } = await import('/src/stores/inventoryStore.ts');
        const { productionItem } = await import('/src/models/machines/Production.ts');
        const p = useProductionStore(),
          inv = useInventoryStore(),
          id = 'core-5';
        for (const item of ['iron', 'wire']) {
          if ((await inv.addItem(inv.currentPlayerId, productionItem(item, 5))) !== 5)
            throw Error('Short ' + item);
        }
        if (
          !(await p.transact(({ production }) => {
            production.lines = ['district-00-00', 'district-00-01'].map((from, i) => ({
              id: 'supply-' + i,
              from,
              to: id,
              kind: 'wire',
              item: 'iron',
              reserve: 0,
              bends: [],
              sections: 2,
              progress: 0,
              paused: false,
              fast: false,
            }));
            production.units[id].stock = { regolith: 48, iron: 24, wire: 6 };
            return '';
          }))
        )
          throw Error(p.message);
        for (const [from, to, item] of [
          [-1, 1, 'regolith'],
          [1, 0, 'iron'],
          [0, 3, 'wire'],
          [3, -1, 'maintenance_kit'],
        ])
          if (!(await p.connectBelt(id, from, to, item))) throw Error(p.message);
      });
      await page.waitForTimeout(1500);
      await capture('line-idle');
      await page.evaluate(async () => {
        const { useProductionStore } = await import('/src/stores/productionStore.ts');
        const p = useProductionStore(),
          id = 'core-5';
        for (const [index, recipe] of [
          [1, 'refine_iron'],
          [0, 'craft_wire'],
          [3, 'craft_maintenance_kit'],
          [4, 'refine_iron'],
        ])
          if (!(await p.orderBay(id, index, recipe, 8))) throw Error(p.message);
      });
      await page.waitForFunction(
        () => scene.meshes.some((m) => m.metadata?.internalLoad && m.isEnabled()),
        null,
        { timeout: 30000 }
      );
      await capture('moving', false);
      await capture('live-line');
      await inside('core-5', [0, 2.72, 2.21], [-2.5, 1.38, -0.79], 1.1);
      await page.waitForFunction(
        () =>
          scene.meshes.some(
            (m) => m.metadata?.internalLoad && m.isEnabled() && m.metadata.item === 'iron'
          ),
        null,
        { timeout: 40000 }
      );
      const read = () =>
        page.evaluate(async () => {
          const p = (await import('/src/stores/productionStore.ts')).useProductionStore();
          const u = p.data.units['core-5'];
          return {
            meter: u.meter,
            stock: u.stock,
            belts: u.belts,
            bays: u.bays,
            loads: scene.meshes
              .filter((m) => m.metadata?.internalLoad && m.isEnabled())
              .map((m) => [m.metadata.item, ...m.position.asArray()]),
          };
        });
      // Start recording only after the performance samples have completed.
      const movie =
        process.env.FACTORY_CLIP === '1'
          ? page.evaluate(async () => {
              const stream = scene.getEngine().getRenderingCanvas().captureStream(30);
              const recorder = new MediaRecorder(stream, {
                mimeType: 'video/webm;codecs=vp8',
                videoBitsPerSecond: 7500000,
              });
              const chunks = [];
              recorder.ondataavailable = (e) => chunks.push(e.data);
              const stopped = new Promise((resolve) => {
                recorder.onstop = resolve;
              });
              recorder.start();
              await new Promise((resolve) => setTimeout(resolve, 5100));
              recorder.stop();
              await stopped;
              stream.getTracks().forEach((track) => track.stop());
              const reader = new FileReader();
              return new Promise((resolve, reject) => {
                reader.onload = () => resolve(reader.result.split(',')[1]);
                reader.onerror = reject;
                reader.readAsDataURL(new Blob(chunks));
              });
            })
          : undefined;
      const start = await read();
      await page.waitForTimeout(500);
      const end = await read();
      assert(start.meter.connected && start.meter.drawKw > 0);
      assert.notDeepEqual(start.loads, end.loads);
      await writeFile(path.join(out, 'live.json'), JSON.stringify({ start, end }, null, 2));
      await capture('iron-in-transit', false);
      if (movie) await writeFile(path.join(out, 'line.webm'), Buffer.from(await movie, 'base64'));
      if (process.env.FACTORY_TIMING === '1') {
        // Whole-building standby also stops two commuter shuttles. Switch
        // just the motors and belts, preserving all eleven transit routes.
        await inside('core-5', [0, 2.36, 4.92], [0, 1.54, -1.82], 1.17);
        const switchLine = (enabled) =>
          page.evaluate(async (enabled) => {
            const p = (await import('/src/stores/productionStore.ts')).useProductionStore();
            window.readLine = () => p.data.units['core-5'];
            if (
              !(await p.transact(({ production }) => {
                const u = production.units['core-5'];
                for (const motor of [...u.bays, ...u.belts]) motor.off = !enabled;
                return '';
              }))
            )
              throw Error(p.message);
          }, enabled);
        for (const [i, enabled] of [true, false, false, true, false, true, true, false].entries()) {
          await switchLine(enabled);
          await page.waitForFunction((enabled) => {
            const { meter, bays } = window.readLine();
            return enabled
              ? meter.drawKw > 0 && bays.some((b) => b.status === 'Processing')
              : meter.drawKw === 0;
          }, enabled);
          const name = 'trial-' + i + (enabled ? '-active' : '-standby');
          await capture(name);
          const meter = await page.evaluate(() => window.readLine().meter);
          assert.equal(meter.drawKw > 0, enabled);
          await writeFile(path.join(out, name + '.power.json'), JSON.stringify(meter));
        }
        await switchLine(true);
      }
      await page.evaluate(async () => {
        const { useProductionStore } = await import('/src/stores/productionStore.ts');
        const { unitFor } = await import('/src/models/machines/Production.ts');
        const p = useProductionStore();
        if (
          !(await p.transact(({ production }) => {
            unitFor(production, 'district-00-09').stock = {
              regolith: 90,
              iron: 15,
              wire: 10,
              maintenance_kit: 1,
              water_ice: 20,
            };
            return '';
          }))
        )
          throw Error(p.message);
      });
      await inside('district-00-09', [1.91, 3.62, 4.11], [0, 1, 0], 0.69);
      const bins = await page.evaluate(
        () => scene.meshes.find((m) => m.metadata?.storageCargo && m.isEnabled())?.metadata.slots
      );
      assert.equal(bins?.length, 9);
      await capture('storage', false);
    }

    await inside('core-5', [1.07, 2.4, 0.57], [3.86, 1.8, 2.49], 0.94);
    await capture('assembler', false);
    await inside('core-5', [-0.77, 2.61, 0.59], [-3.86, 2.07, 2.49], 1.16);
    await capture('press', false);
  }
  await inside('core-5', [1.56, 2.57, -2.59], [3.86, 1.98, -0.58], 0.685);
  if (!reference)
    await page.waitForFunction(
      () =>
        window.scene.meshes.some(
          (m) =>
            m.metadata?.oreMill && m.isEnabled() && m.sourceMesh?.subMeshes[0]?.effect?.isReady()
        ),
      null,
      { timeout: 12000 }
    );
  await capture('mill');
  if (process.env.FACTORY_COMPARE === '1') {
    // Compare the same fitted room and GPU context. The control restores
    // the original far plane before Babylon selects visible geometry.
    await page.evaluate(() => {
      const before = scene.onBeforeActiveMeshesEvaluationObservable;
      let full;
      const first = before.add(
        () => {
          full = scene.frustumPlanes[1].d;
        },
        -1,
        true
      );
      const last = before.add(() => {
        if (window.fullFactoryRange) scene.frustumPlanes[1].d = full;
      });
      window.stopComparison = () => {
        before.remove(first);
        before.remove(last);
      };
    });
    for (const name of ['full-1', 'sealed-1', 'sealed-2', 'full-2']) {
      await page.evaluate((full) => {
        window.fullFactoryRange = full;
      }, name.startsWith('full'));
      await page.waitForTimeout(750);
      await capture(name);
    }
    await page.evaluate(() => {
      window.stopComparison();
    });
  }
  await inside('core-5', [-1.45, 2.36, 1.55], [-3.86, 1.99, -0.58], 0.72);
  await capture('mill-side', false);
  const details = () =>
    page.evaluate(() => {
      const items = window.scene.meshes.filter((m) => m.metadata?.oreMill && m.isEnabled());
      return items.map((m) => ({
        site: m.metadata.buildingId,
        triangles: m.getTotalIndices() / 3,
        material: m.material?.name,
        geometry: m.geometry?.uniqueId,
        shaders: m.sourceMesh?.subMeshes[0]?.effect?.defines
          ?.split('\n')
          .filter((d) => /^#define (TT_|DETAIL$|SHADOW0|VERTEXCOLOR)/.test(d)),
        detail: m.material?.detailMap?.isEnabled,
        shadows: m.receiveShadows,
        collider: m.checkCollisions,
      }));
    });
  const close = await details();
  await inside('district-01-04', [0.91, 1.72, 0.19], [-1.09, 1.41, -1.48], 1.01);
  await capture('berth', false);
  await inside('district-01-04', [-0.36, 1.73, -0.49], [1.69, 1.47, 0.8], 0.97);
  await capture('grow', false);
  const far = await details();
  await writeFile(path.join(out, 'equipment.json'), JSON.stringify({ close, far }, null, 2));
  if (!reference) {
    assert.equal(close.length, 2);
    assert.equal(close[0].geometry, close[1].geometry);
    assert(
      close.every(
        (m) => m.site === 'core-5' && m.triangles <= 3200 && m.shadows && m.detail && !m.collider
      )
    );
    assert.equal(far.length, 0);
    for (const feature of ['TT_CASTING', 'DETAIL', 'VERTEXCOLOR', 'SHADOW0'])
      assert(
        close.every((m) => m.shaders?.includes('#define ' + feature)),
        'Missing mill shader feature ' + feature
      );
    await walkThroughAirlock();
    if (process.env.FACTORY_TIMING === '1' && process.env.FACTORY_RUN === '1') {
      await page.waitForFunction(() => window.readLine().stock.maintenance_kit > 0, null, {
        timeout: 75000,
      });
      const output = await page.evaluate(async () => {
        const p = (await import('/src/stores/productionStore.ts')).useProductionStore();
        const { stock, meter } = p.data.units['core-5'];
        return { stock, meter, completed: p.data.completed };
      });
      assert(output.stock.maintenance_kit > 0 && output.completed.craft_maintenance_kit > 0);
      await writeFile(path.join(out, 'output.json'), JSON.stringify(output, null, 2));
    }
  }
}

async function inspectSurfaces() {
  // Retain the benchmark framebuffer. Resizing can invalidate temporary
  // shadow and glow targets during a camera switch on memory-limited GPUs.
  const report = {};
  for (const [name, eye, target, fov] of [
    ['loading-bay', [-6.5, 2.2, 10.7], [-9.1, 1.9, 5.55], 0.87],
    ['fabrication', [-11, 1.75, 4.9], [-11, 1.62, -2], 1.03],
    ['facade', [22, 3.2, -16], [32, 5.5, -26], 0.82],
    ['clear', [-27, 5.2, -49], [8, 4, 2], 0.85],
    ['storm', [-27, 5.2, -49], [8, 4, 2], 0.85],
  ]) {
    if (name === 'storm')
      await page.evaluate(() => {
        window.surveyWeatherTime = 3340000;
      });
    await pose(eye, target, fov);
    await page.waitForFunction(
      () => {
        const s = window.scene;
        const m = s.meshes.find((m) => m.name.includes('core-5') && m.name.endsWith('_steel'));
        return (
          !s.getEngine()._gl.isContextLost() &&
          !!(m?.sourceMesh || m)?.subMeshes[0]?.effect?.isReady()
        );
      },
      null,
      { timeout: 15000 }
    );
    report[name] = await page.evaluate(() => {
      const s = window.scene;
      const active = s.getActiveMeshes();
      const mats = new Map();
      for (let i = 0; i < active.length; i++) {
        const m = active.data[i],
          src = m.sourceMesh || m,
          mat = m.material;
        if (!mat || mats.has(mat) || !mat.detailMap) continue;
        const effect = src.subMeshes?.[0]?.effect;
        const defines = effect?.defines || '';
        mats.set(mat, {
          mesh: m.name,
          material: mat.name,
          triangles: src.getTotalIndices() / 3,
          uv: src.isVerticesDataPresent('uv'),
          alpha: mat.alpha,
          detail: mat.detailMap.isEnabled,
          detailScale: mat.detailMap.texture?.uScale,
          bump: mat.bumpTexture?.name,
          roughnessMap: mat.metallicTexture?.name,
          metal: mat.metallic,
          rough: mat.roughness,
          albedo: mat.albedoTexture?.name,
          features: defines
            .split('\n')
            .filter((line) =>
              /^#define (TT_|DETAIL$|SS_TRANSLUCENCY$|BUMP$|TONEMAPPING|SHADOW0|FOG$|METALLICWORKFLOW|VERTEXCOLOR)/.test(
                line
              )
            ),
          scattering: mat.subSurface?.isTranslucencyEnabled,
          compiled: effect?.isReady(),
          shadows: m.receiveShadows,
        });
      }
      return {
        climate: s.metadata?.climate,
        fog: s.fogDensity,
        tone: s.imageProcessingConfiguration.toneMappingType,
        glow: s.effectLayers?.map((l) => [l.name, l.isEnabled]),
        materials: [...mats.values()],
      };
    });
    const png = await page.screenshot({ path: path.join(out, name + '.png') });
    assert(png.length > 50000, 'Empty surface capture for ' + name);
    console.log(name, report[name].climate, report[name].fog);
  }
  await writeFile(path.join(out, 'materials.json'), JSON.stringify(report, null, 2));
  if (quality !== 'high') return;
  for (const [view, shot] of Object.entries(report)) {
    const active = shot.materials.filter((m) => m.compiled);
    const uses = (m, name) => m.features.includes('#define ' + name);
    const steel = active.find((m) => m.material === 'master_arcology_steel');
    assert(steel, 'Missing compiled factory steel in ' + view);
    for (const feature of [
      'DETAIL',
      'TT_CLADDING',
      'TT_FOG_BANKS',
      'TT_SURFACE_RIM',
      'SHADOW0',
      'TONEMAPPING 2',
    ])
      assert(uses(steel, feature), view + ' steel missing ' + feature);
    assert(
      active.some((m) => m.scattering && uses(m, 'SS_TRANSLUCENCY')),
      'Missing translucency in ' + view
    );
    assert(
      shot.glow.some(([name, on]) => name === 'glow' && on),
      'Missing bloom in ' + view
    );
  }
  assert(report.storm.climate.dust > report.clear.climate.dust, 'Dust front missed the city');
  assert(report.storm.fog > report.clear.fog, 'Storm did not increase extinction');
}

async function pose(eye, target, fov = 0.8) {
  await page.evaluate(
    ({ eye, target, fov }) => {
      const s = window.scene,
        V = s.activeCamera.position.constructor;
      const y = window.terrainManager.sampleHeightAtEngine(0, 0).y;
      const vec = ([x, h, z]) => new V(x, h + y, z);
      const c =
        s.getCameraByName('survey camera') ||
        new s.activeCamera.constructor('survey camera', vec(eye), s);
      c.position.copyFrom(vec(eye));
      c.setTarget(vec(target));
      c.fov = fov;
      c.minZ = 0.07;
      c.maxZ = 600;
      s.activeCamera = c;
    },
    { eye, target, fov }
  );
  await page.waitForTimeout(fieldTimings ? 4500 : field ? 900 : 2000);
}
async function capture(name, sample = true) {
  const data = await page.evaluate(async ({ measure, detailed, sampleMs, traceFrames }) => {
    const s = window.scene,
      perf = window.__GAME_PERF__,
      samples = [];
    if (measure) {
      perf.start();
      const t = performance.now();
      do {
        await new Promise((r) => setTimeout(r, 100));
        const m = perf.snapshot(true).scene;
        if (m) samples.push([m.gpuMs, m.drawCalls, m.activeTriangles, m.cpuMs]);
      } while (performance.now() - t < sampleMs);
      perf.stop();
    }
    const metrics = [0, 1, 2, 3].map((i) => {
      const v = samples
        .map((a) => a[i])
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      return v[Math.floor(v.length / 2)];
    });
    const batches = {};
    const counts = {};
    const active = s.getActiveMeshes();
    for (let i = 0; i < active.length; i++) {
      const m = active.data[i];
      if (m.metadata?.districtBatch) batches[m.name] = (batches[m.name] || 0) + m.thinInstanceCount;
      const k = m.metadata?.blueprintId || m.name.split(/[_ ]/)[0];
      counts[k] = (counts[k] || 0) + 1;
    }
    const colony = JSON.parse(localStorage.getItem('terraform-colony-v1') || '{}');
    const crew = s.getMeshByName('Crew silhouettes');
    const gl = s.getEngine()._gl;
    // Copy the rolling trace only after the timed window has stopped.
    const frames = measure && detailed ? perf.report().frames : [];
    return {
      transit: s.getMeshByName('District transit')?.metadata,
      crowd: crew?.metadata,
      metrics,
      ...(measure && detailed ? {
        batches,
        renderedShuttles: s.getMeshByName('Autonomous shuttle')?.thinInstanceCount,
        zones: perf.snapshot(true).zones,
        render: perf.snapshot().scene,
        graphics: { shadows: s.shadowsEnabled, fog:s.fogEnabled, glow:s.effectLayers.some(l=>l.name==='glow' && l.isEnabled) },
        frameTimes: frames.map(f => f.frameMs),
        ...(traceFrames ? { frameData: frames, longTasks: perf.snapshot().longTasks } : {})
      }:{}),
      frame: measure ? perf.snapshot().summary : null,
      renderer: gl.getParameter(
        gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL
      ),
      meshes: s.meshes.length,
      active: active.length,
      counts,
      buildings: window.__GAME_DEBUG__.getState().placedBuildingCount,
      roots: new Set(
        s.transformNodes.filter((n) => n.metadata?.buildingId).map((n) => n.metadata.buildingId)
      ).size,
      roster: colony.residents?.length,
      clock: colony.clock,
      full: s.transformNodes.filter((n) => /^Colonist \d+$/.test(n.name) && n.isEnabled()).length,
      proxies: crew?.isEnabled() ? crew.thinInstanceCount : 0,
      materials: s.materials.length,
      samples,
    };
  }, {
    measure: sample,
    detailed: stress,
    sampleMs: fieldTimings ? 8500 : 5000,
    traceFrames: process.env.DISTRICT_FRAME_TRACE === '1',
  });
  console.log(
    name,
    data.metrics,
    data.frame?.p95Ms,
    data.meshes,
    data.active,
    data.roots,
    data.roster,
    data.clock,
    data.full,
    data.proxies,
    data.transit
  );
  await writeFile(
    path.join(out, name + '.json'),
    JSON.stringify({ ...data, quality, origin, errors, misses }, null, 2)
  );
  await page.screenshot({ path: path.join(out, name + '.png') });
  if (stress && process.env.DISTRICT_DRAWS === '1') {
    const { drawCensus } = await import('./district-draws.mjs');
    const census = await drawCensus(page);
    await writeFile(path.join(out, name + '-draws.json'), JSON.stringify(census));
  }
  if (mode === 'colony') {
    assert.equal(data.roots, 256);
    assert.equal(data.roster, 208);
  } else if (mode === 'city') {
    assert.equal(data.roots, stress ? 292 : 268);
    assert.equal(data.roster, 232);
    if (stress) {
      // One tube in this fixture is pedestrian-only after the road survey.
      assert.equal(data.transit?.links, name.startsWith('skyline') ? 8 : 13);
      assert.equal(data.transit.shuttles, data.transit.links - 1);
      if (sample) assert.equal(data.renderedShuttles, data.transit.shuttles);
      if (sample && quality === 'high') {
        assert.equal(data.render.renderScale, 1);
        assert.deepEqual(data.graphics, { shadows:true, fog:true, glow:true });
      }
      return;
    }
    assert.equal(data.transit?.links, 11);
    assert.equal(data.transit?.commuters, 24);
    assert.equal(data.transit?.shuttles, 11);
  }
}
try {
  if (recover) {
    const { testPatchRecovery } = await import('./field-review.mjs');
    recovery = await testPatchRecovery(page, out);
  }
  if (fallback) await page.route('**/mars/patch_*.raw', (r) => r.abort());
  await page.goto(url.href, { waitUntil: 'domcontentloaded' });
  // Give each fresh benchmark profile the same immutable native heightfields.
  // Keep the normal cache lookup, decoder, streaming and mesh generation live.
  if (stress && process.env.DISTRICT_TILES) {
    const tiles = [];
    for (let z = 25; z <= 32; z++) {
      for (let x = 25; x <= 32; x++) {
        const name = `patch_${z}_${x}.raw`;
        const bytes = await readFile(path.join(process.env.DISTRICT_TILES, name));
        assert.equal(bytes.length, 128 * 128 * 2, name);
        tiles.push([name, bytes.toString('base64')]);
      }
    }
    await page.evaluate(async (tiles) => {
      const cache = await caches.open('terraform-mars-128-v1');
      for (const [name, data] of tiles) {
        const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
        await cache.put('https://ashmartian.com/mars/' + name, new Response(bytes));
      }
    }, tiles);
  }
  await page.evaluate(
    ({ origin, playerId }) => {
      localStorage.setItem('terraform_together_player_id', playerId);
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({
          position: { x: origin[0] / 18432, z: origin[1] / 9216 },
          timestamp: new Date().toISOString(),
        })
      );
      localStorage.setItem(
        'settings',
        JSON.stringify([
          { name: 'music', value: false },
          { name: 'sound', value: false },
        ])
      );
    },
    { origin, playerId }
  );
  await ready();
  console.log('terrain', await page.evaluate(() => __GAME_DEBUG__.getState().loadedChunkCount));
  if (field && !fieldTimings) {
    await page.waitForTimeout(5200);
    await page.screenshot({ path: path.join(out, 'landing.png') });
  }
  if (settled) await install();
  await page.waitForTimeout(fieldTimings ? 9800 : 7000);
  await recovery?.check();
  const fastAudit = audit && process.env.SURFACE_ONLY === '1';
  if (field) await capture('street', false);
  else if (stress || (settled && !fastAudit)) await capture('street');
  // Optional extended gameplay sample with the actual HUD and player camera.
  if (stress && process.env.DISTRICT_STREET_HOLD === '1') {
    for (let i = 1; i <= 5; i++) await capture('street-' + i);
  }
  const hideHUD = await page.addStyleTag({
    content: '#level > :not(canvas),body > :not(#app){ visibility:hidden !important }',
  });
  await page.evaluate(() => {
    for (const t of scene.textures) if (t.rootContainer) t.rootContainer.isVisible = false;
  });
  if (mode === 'city' && !field) {
    await pose([-71, 54, -85], [3, 0, 4], 0.85);
    if (!fastAudit) await capture('city');
  }
  if (field) {
    const { fieldReview } = await import('./field-review.mjs');
    await fieldReview(page, out, pose, fieldTimings ? capture : undefined);
  } else if (stress) await measureDistrict({page,pose,capture,out});
  else if (audit && process.env.EQUIPMENT) await inspectEquipment(process.env.EQUIPMENT === 'reference');
  else if (audit && process.env.CITY_TIMINGS_ONLY !== '1') await inspectSurfaces();
  else if (mode === 'city' && process.env.CITY_TIMINGS_ONLY !== '1') {
    await page.setViewportSize({ width: 1600, height: 900 });
    await pose([-48, 27, -64], [0, 8, 4], 0.75);
    await capture('skyline', false);
    await pose([37, 18, -58], [-8, 9, -1], 0.78);
    await capture('gardens', false);
    await pose([48, 26, 56], [-4, 8, 0], 0.82);
    await capture('uptown', false);
    await pose([-11, 1.75, 4.9], [-11, 1.62, -2], 1.03);
    await capture('factory', false);
    await pose([11, 2.1, -15], [11, 3.6, -26], 1);
    await capture('forest', false);
    await page.waitForTimeout(750);
    await page.screenshot({ path: path.join(out, 'forest-breeze.png') });
    await pose([-4, 7.4, -14], [3, 5, 1], 0.78);
    await capture('bridge', false);
    await pose([-1, 4, -13], [10, 3, 0], 0.92);
    await capture('avenue', false);
    // Follow a paid flight with a survey camera, without moving the aircraft.
    await page.waitForFunction(
      () => {
        const drone = scene.getMeshByName('Methalox drone');
        if (!drone?.isEnabled()) return false;
        const p = drone.position;
        return p.y - terrainManager.sampleHeightAtEngine(p.x, p.z).y > 13.5;
      },
      null,
      { timeout: 45000 }
    );
    await page.evaluate(() => {
      const camera = scene.activeCamera,
        drone = scene.getMeshByName('Methalox drone');
      const offset = camera.position.clone().set(-3.5, 1.15, 3.5);
      camera.fov = 0.74;
      const observer = scene.onBeforeRenderObservable.add(() => {
        camera.position.copyFrom(drone.position).addInPlace(offset);
        camera.setTarget(drone.position);
      });
      window.stopSurvey = () => scene.onBeforeRenderObservable.remove(observer);
    });
    await page.waitForTimeout(200);
    await capture('drone', false);
    await page.evaluate(() => window.stopSurvey());
    const ledger = await page.evaluate(async () => {
      const db = await new Promise((ok, no) => {
        const req = indexedDB.open('game-inventory');
        req.onsuccess = () => ok(req.result);
        req.onerror = () => no(req.error);
      });
      const data = await new Promise((ok, no) => {
        const req = db
          .transaction('player-inventories')
          .objectStore('player-inventories')
          .get('terraform-production-v1');
        req.onsuccess = () => ok(req.result);
        req.onerror = () => no(req.error);
      });
      db.close();
      return { factory: data.units['core-5'], flightDeck: data.flightDeck };
    });
    assert(ledger.flightDeck.flights > 0);
    assert.equal(ledger.flightDeck.fuel + ledger.flightDeck.flights, 60);
    assert(ledger.factory.stock.iron > 0);
    assert.equal(ledger.factory.stock.iron * 3 + ledger.factory.stock.regolith, 100);
    console.log(ledger);
    await writeFile(path.join(out, 'production.json'), JSON.stringify(ledger, null, 2));
    await walkThroughAirlock();
    await pose([-11, 2.25, 3.45], [-11, 1.5, -2.12], 0.9);
    await hideHUD.evaluate((el) => el.remove());
    await page.evaluate(() => __GAME_DEBUG__.openMachineMenu('core-5', 'industrial_factory_01'));
    const panel = page.getByTestId('flight-deck');
    await panel.waitFor({ timeout: 6000 });
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(out, 'controls.png') });
    await panel.getByText('Pause flights').click();
    await panel.getByText('Enable flights').waitFor();
    await panel.getByText('Enable flights').click();
    await panel.getByText('Pause flights').waitFor();
  } else if (mode === 'colony') {
    await pose([-71, 54, -85], [3, 0, 4], 0.85);
    await capture('overlook');
    await pose([-16, 5, -16], [16, 1.8, 29], 0.86);
    await capture('district');
  } else if (!settled) {
    const terrain = await page.evaluate(([x, z]) => {
      const key = Math.floor(x / 128) + '_' + Math.floor(z / 128);
      const m = scene.getMeshByName('terrain_chunk_' + key);
      const pos = m.getVerticesData('position'),
        heights = [];
      for (let i = 1; i < 128 * 128 * 3; i += 3) heights.push(pos[i]);
      const rocks = scene.meshes
        .filter((m) => m.name.startsWith('outcrop_') && m.isEnabled())
        .flatMap((m) =>
          m.thinInstanceGetWorldMatrices().map((t) => {
            const world = t.multiply(m.computeWorldMatrix(true));
            const p = world.getTranslation();
            return {
              x: p.x,
              y: p.y - terrainManager.sampleHeightAtEngine(0, 0).y,
              z: p.z,
              r: world.getRow(0).length(),
              h: world.getRow(1).length(),
              form: m.name.endsWith('slab') ? 'slab' : m.name.endsWith('crag') ? 'crag' : 'bed',
            };
          })
        )
        .filter((p) => Math.hypot(p.x, p.z) < 65)
        .sort((a, b) => b.r - a.r);
      const low = Math.min(...heights),
        high = Math.max(...heights);
      const y0 = terrainManager.sampleHeightAtEngine(0, 0).y;
      const ground = (x, z) => terrainManager.sampleHeightAtEngine(x, z)?.y - y0;
      // Look across the escarpment with the lens well clear of the foreground.
      const around = (x, z, r) =>
        Array.from({ length: 24 }, (_, i) => {
          const a = (i * Math.PI) / 12,
            u = x + r * Math.sin(a),
            v = z + r * Math.cos(a);
          return [u, ground(u, v), v];
        })
          .filter((p) => p.every(Number.isFinite))
          .sort((a, b) => a[1] - b[1]);
      const views = around(0, 0, 44);
      const scenic = views[8];
      scenic[1] = Math.max(scenic[1] + 12, 18);
      let close;
      for (const rock of rocks) {
        const { x, y, z, r } = rock;
        if (Math.hypot(x, z) < 14 || r < 0.95) continue;
        for (const [u, h, v] of around(x, z, 3.6 * r + 2)) {
          // Prefer an offset angle so the player is out of the foreground.
          const t = Math.min(1, Math.max(0, (x * u + z * v) / (u * u + v * v)));
          if (Math.hypot(x - t * u, z - t * v) < r * 1.5 + 1 || h > y + 1.5 || h < y - 2) continue;
          const eyeY = Math.max(h + 2.25, y + 1.85);
          if (
            [0.25, 0.5, 0.75].some(
              (k) =>
                ground(x + (u - x) * k, z + (v - z) * k) >
                y + 0.6 * r + (eyeY - y - 0.6 * r) * k - 0.55
            )
          )
            continue;
          close = { eye: [u, eyeY, v], target: [x, y + 0.55 * r, z] };
          break;
        }
        if (close) break;
      }
      return {
        key,
        low,
        high,
        relief: high - low,
        rocks: rocks.length,
        largest: rocks[0],
        forms: Object.fromEntries(
          ['bed', 'slab', 'crag'].map((form) => [form, rocks.filter((r) => r.form === form).length])
        ),
        candidates: rocks
          .filter((r) => r.h > 1.2)
          .sort((a, b) => b.h - a.h)
          .slice(0, 12),
        scenic,
        close,
      };
    }, origin);
    console.log(terrain);
    await writeFile(path.join(out, mode + '-survey.json'), JSON.stringify(terrain, null, 2));
    if (mode === 'contact') {
      // Drive the active player, with the normal gameplay camera and gravity.
      const report = await page.evaluate(async (rocks) => {
        const foot = scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
        const V = foot.position.constructor;
        const ground = (x, z) => terrainManager.sampleHeightAtEngine(x, z).y;
        const frame = () => new Promise(requestAnimationFrame);
        for (const rock of rocks) {
          const { x, z, r } = rock;
          const attempts = Array.from({ length: 12 }, (_, i) => {
            const theta = (i * Math.PI) / 6;
            const u = x - (r + 1.9) * Math.sin(theta),
              v = z - (r + 1.9) * Math.cos(theta);
            return { u, v, theta, grade: Math.abs(ground(u, v) - ground(x, z)) };
          }).sort((a, b) => a.grade - b.grade);
          for (const { u, v, theta } of attempts.slice(0, 3)) {
            foot.position.set(u, ground(u, v) + 1.15, v);
            foot.rotation.y = theta;
            foot.computeWorldMatrix(true);
            await new Promise((ok) => setTimeout(ok, 700));
            const mesh = scene.meshes.find(
              (m) =>
                m.metadata?.basalt &&
                Math.hypot(m.absolutePosition.x - x, m.absolutePosition.z - z) < 0.05
            );
            if (!mesh) continue;
            const field = mesh.parent
              .getChildMeshes()
              .find((m) => m.geometry === mesh.geometry && m.hasThinInstances);
            if (!field) throw Error('Rock contact has no matching visible geometry');
            const before = field.thinInstanceCount;
            let touches = 0;
            const watch = foot.onCollideObservable.add((other) => {
              if (other === mesh) touches++;
            });
            const start = foot.position.asArray();
            const step = new V(Math.sin(theta) * 0.115, 0, Math.cos(theta) * 0.115);
            for (let k = 0; k < 55 && touches < 6; k++) {
              foot.moveWithCollisions(step);
              await frame();
            }
            foot.onCollideObservable.remove(watch);
            if (touches >= 6) {
              return {
                rock,
                start,
                end: foot.position.asArray(),
                group: mesh.collisionGroup,
                touches,
                before,
                after: field.thinInstanceCount,
                visible: field.isEnabled() && field.isVisible,
              };
            }
          }
        }
        throw Error('Failed to make repeated contact with a boulder');
      }, terrain.candidates);
      console.log('collision', report);
      await writeFile(path.join(out, 'contact.json'), JSON.stringify(report, null, 2));
      assert(report.visible && report.group === 16 && report.before === report.after);
      await page.screenshot({ path: path.join(out, 'contact.png') });
    } else {
      await pose(terrain.scenic, [0, 0, 0]);
      await capture(mode);
      if (terrain.close) {
        await pose(terrain.close.eye, terrain.close.target, 0.72);
        await capture(mode + '-rocks', false);
      }
    }
  }
  console.log('errors', errors.length, 'fallback', misses.length);
  assert.equal(errors.length, 0);
  assert.equal(misses.length > 0, fallback);
} finally {
  await browser.close();
}
