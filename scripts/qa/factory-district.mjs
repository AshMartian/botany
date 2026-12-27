import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

// Add an industrial district beyond the north edge of the occupied city.
// Seed hardware and starting buffers only. Cargo, charge, and output start empty.
export function factoryDistrict(buildings, player) {
  const units = {},
    lines = [];
  const site = (id, blueprint, x, z) => {
    buildings.push({
      id,
      blueprintId: blueprint + '_01',
      anchorVersion: 2,
      position: { x, z },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: player,
      ...(blueprint === 'industrial_factory' ? { factoryLayout: 1 } : {}),
    });
    return id;
  };
  function link(from, to, item) {
    const [a, b] = [from, to].map((id) => buildings.find((s) => s.id === id).position);
    const distance = Math.hypot(a.x - b.x, a.z - b.z);
    assert(distance <= (item ? 48 : 24));
    lines.push({
      from,
      to,
      kind: item ? 'belt' : 'wire',
      item: item ?? 'iron',
      id: from + '-' + to,
      fast: !!item,
      reserve: 0,
      sections: Math.ceil(distance / 8),
      progress: 0,
      paused: false,
      bends: [],
    });
  }
  const specs = [
    ['mill', 'refine_iron', ['regolith'], 'iron', { regolith: 96 }],
    ['press', 'craft_wire', ['iron'], 'wire', { iron: 60 }],
    [
      'assembler',
      'craft_maintenance_kit',
      ['iron', 'wire'],
      'maintenance_kit',
      { iron: 72, wire: 18 },
    ],
  ];
  for (const [i, [kind, recipeId, inputs, output, stock]] of specs.entries()) {
    const x = (i - 1) * 30,
      z = -91;
    site(kind, 'industrial_factory', x, z);
    const unit = (units[kind] = { stock, progress: 0, batches: 0, bays: [], belts: [] });
    for (let slot = 0; slot < 6; slot++) {
      unit.bays.push({ kind, recipeId, batches: 50, progress: 0 });
      for (const item of inputs) unit.belts.push({ from: -1, to: slot, item });
      unit.belts.push({ from: slot, to: -1, item: output });
    }
    const relay = site(kind + '-relay', 'power_pylon', x, z - 13);
    for (const offset of [-12, -4, 4, 12])
      link(site(kind + '-wind' + offset, 'wind_turbine', x + offset, z - 22), relay);
    link(relay, kind);
    for (const side of [-1, 1]) {
      const depot = site(kind + '-store' + side, 'storage_depot', x + side * 9, z + 13);
      const item = i === 0 ? 'regolith' : i === 1 || side === -1 ? 'iron' : 'maintenance_kit';
      const outbound = item === 'maintenance_kit';
      units[depot] = { stock: outbound ? {} : { [item]: 180 }, progress: 0, batches: 0 };
      if (outbound) link(kind, depot, item);
      else link(depot, kind, item);
    }
  }
  link('mill', 'press', 'iron');
  link('press', 'assembler', 'wire');
  return { units, lines };
}

async function ledger(page) {
  return page.evaluate(async () => {
    const db = await new Promise((ok, no) => {
      const r = indexedDB.open('game-inventory');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const state = await new Promise((ok, no) => {
      const r = db
        .transaction('player-inventories')
        .objectStore('player-inventories')
        .get('terraform-production-v1');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    db.close();
    const { units, lines, completed } = state;
    const plants = ['mill', 'press', 'assembler'];
    return {
      completed,
      factories: plants.map((id) => {
        const { stock, meter, bays, belts } = units[id];
        return {
          id,
          stock,
          meter,
          outbound: belts.reduce((n, b) => n + (b.to === -1 ? (b.cargo?.quantity ?? 0) : 0), 0),
          remaining: bays.map((b) => b.batches),
          loads: belts.filter((b) => b.cargo).length,
        };
      }),
      depots: Object.fromEntries(
        Object.keys(units)
          .filter((k) => k.includes('-store'))
          .map((k) => [k, units[k].stock])
      ),
      belts: lines
        .filter((l) => l.kind === 'belt')
        .map((l) => [l.from, l.to, l.item, l.status, l.progress]),
      wires: lines.filter((l) => l.kind === 'wire').length,
    };
  });
}

export async function measureDistrict({ page, pose, capture, out }) {
  const start = await ledger(page);
  assert.equal(start.factories.length, 3);
  assert.equal(start.wires, 15);
  assert.equal(start.belts.length, 8);
  const height = await page.evaluate(
    () =>
      window.terrainManager.sampleHeightAtEngine(0, -91).y -
      window.terrainManager.sampleHeightAtEngine(0, 0).y
  );
  const floor = ['floor', [0, height + 2.3, -86.2], [0, height + 1.5, -93], 1.17];
  const yard = ['yard', [-14, height + 6, -69], [1, height + 2, -92], 1.04];
  const city = ['skyline', [-86, 76, -147], [0, 2, -21], 0.95];
  const scenes = [floor, yard, city];
  if (process.env.DISTRICT_REPEAT === '1')
    scenes.push(...[city, yard, floor].map(([name, ...v]) => [name + '-repeat', ...v]));
  for (const [name, ...view] of scenes) {
    await pose(...view);
    await capture(name);
    await writeFile(
      path.join(out, name + '-ledger.json'),
      JSON.stringify(await ledger(page), null, 2)
    );
  }
  if (process.env.DISTRICT_PROFILE === '1') {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Profiler.enable');
    for (const [name, ...view] of [floor, yard]) {
      await pose(...view);
      await cdp.send('Profiler.start');
      await page.waitForTimeout(4500);
      const { profile } = await cdp.send('Profiler.stop');
      await writeFile(path.join(out, name + '.cpuprofile'), JSON.stringify(profile));
    }
    await cdp.detach();
  }
  const finish = await ledger(page);
  // Count actual dispatches from each plant. Starting stock contains none
  // of its own output. Exclude finished loads still on their internal belts.
  const delivered = {};
  for (const [i, item] of ['iron', 'wire', 'maintenance_kit'].entries()) {
    const plant = finish.factories[i];
    const made = plant.remaining.reduce((n, b) => n + 50 - b, 0) * (i === 1 ? 3 : 1);
    delivered[item] = made - (plant.stock[item] ?? 0) - plant.outbound;
    assert(delivered[item] > 0, item + ' did not leave the factory');
  }
  assert.equal(delivered.maintenance_kit, finish.depots['assembler-store1'].maintenance_kit);
  await writeFile(
    path.join(out, 'line.json'),
    JSON.stringify({ start, finish, delivered }, null, 2)
  );
  for (const [i, plant] of finish.factories.entries()) {
    assert(plant.meter.connected && plant.meter.usedKwh > start.factories[i].meter.usedKwh);
    assert.equal(plant.meter.powered.length, 6);
    assert(plant.remaining.every((n) => n < 50));
    assert.equal(plant.meter.runningBelts.length, i === 2 ? 18 : 12);
  }
  for (const key of ['refine_iron', 'craft_wire', 'craft_maintenance_kit'])
    assert(finish.completed[key] > (start.completed[key] ?? 0), key);
  assert(finish.depots['assembler-store1'].maintenance_kit > 0, 'No finished shipment');
  for (const [key, value] of Object.entries(finish.depots))
    if (key !== 'assembler-store1')
      assert(Object.values(value)[0] < Object.values(start.depots[key])[0]);
  console.log('Deliveries', finish.depots['assembler-store1'], finish.completed);
  if (process.env.DISTRICT_VERIFY_GPU === '1')
    await verifyDistrictGpu(page, pose, [floor, yard, city], out);
}

// WebGL readback deliberately runs after all performance windows. In particular,
// turn from one interior to many buildings, growing a partial instance buffer.
async function verifyDistrictGpu(page, pose, views, out) {
  const checks = [];
  for (const [name, ...camera] of views) {
    await pose(...camera);
    const result = await page.evaluate(async () => {
      const s = window.scene;
      const gl = s.getEngine()._gl;
      const mismatched = [];
      const read = () => {
        const active = s.getActiveMeshes();
        const draws = active.data.slice(0, active.length).filter((m) => m.metadata?.districtBatch);
        let count = 0;
        const rotors = [];
        const previous = gl.getParameter(gl.COPY_READ_BUFFER_BINDING);
        try {
          for (const draw of draws) {
            const n = draw.thinInstanceCount;
            const gpu = new Float32Array(n * 16);
            gl.bindBuffer(
              gl.COPY_READ_BUFFER,
              draw.getVertexBuffer('world0').getBuffer().underlyingResource
            );
            gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, gpu);
            const cpu = draw._thinInstanceDataStorage.matrixData;
            if (
              !gpu.every((v, i) => Number.isFinite(v) && v === cpu[i]) ||
              draw.isPickable ||
              draw.checkCollisions
            )
              mismatched.push(draw.name);
            if (draw.name.endsWith('_airfoil_hull'))
              for (let i = 0; i < n; i++) rotors.push(gpu.slice(i * 16, i * 16 + 16));
            count += n;
          }
        } finally {
          gl.bindBuffer(gl.COPY_READ_BUFFER, previous);
        }
        return { draws: draws.length, count, rotors };
      };
      // Thin instance slots are compacted on each selection. A rotating
      // blade can enter the frustum between samples. Use the stationary
      // hub as identity, with the source pose for initially culled blades.
      const hub = (m) => m.slice(12, 15).join(',');
      const poses = () => {
        const matrices = new Map();
        for (const mesh of s.meshes) {
          if (!mesh.isAnInstance || !mesh.sourceMesh?.name.endsWith('_airfoil_hull')) continue;
          const matrix = mesh.computeWorldMatrix().m.slice();
          const key = hub(matrix);
          if (matrices.has(key)) throw new Error('Duplicate rotor hub ' + key);
          matrices.set(key, matrix);
        }
        return matrices;
      };
      const initial = poses();
      const first = read();
      const visible = new Map(first.rotors.map((m) => [hub(m), m]));
      // Wall time alone can elapse while the browser is blocked on readback.
      const until = performance.now() + 350;
      for (let frames = 0; frames < 3 || performance.now() < until; frames++)
        await new Promise((resolve) => s.onAfterRenderObservable.addOnce(() => resolve()));
      const last = read();
      const current = poses();
      const seen = new Set();
      let entered = 0;
      const spinning = last.rotors.filter((v) => {
        const key = hub(v);
        if (seen.has(key)) throw new Error('Duplicate GPU rotor ' + key);
        seen.add(key);
        const actual = current.get(key);
        if (!actual || !v.every((n, i) => Math.abs(n - actual[i]) < 0.0001))
          mismatched.push('rotor pose ' + key);
        if (!visible.has(key)) entered++;
        const previous = visible.get(key) ?? initial.get(key);
        return previous && v.slice(0, 12).some((n, j) => Math.abs(n - previous[j]) > 0.001);
      }).length;
      const solids = s.meshes.filter(
        (m) =>
          m.metadata?.type === 'placedBuilding' &&
          m.isAnInstance &&
          m.isPickable &&
          m.checkCollisions
      );
      const shadows = s.lights.flatMap(
        (l) => l.getShadowGenerator()?.getShadowMap()?.renderList ?? []
      );
      return {
        draws: last.draws,
        instances: last.count,
        rotors: last.rotors.length,
        spinning,
        entered,
        solids: solids.length,
        casters: solids.filter((m) => shadows.includes(m)).length,
        mismatched,
      };
    });
    checks.push({ name, ...result });
    await page.screenshot({ path: path.join(out, name + '-check.png') });
  }
  await writeFile(path.join(out, 'gpu.json'), JSON.stringify(checks, null, 2));
  for (const check of checks) {
    assert.deepEqual(check.mismatched, []);
    assert(check.instances > 0 && check.casters > 0);
    assert.equal(check.spinning, check.rotors);
    if (check.name === 'skyline') assert(check.rotors >= 50);
  }
}
