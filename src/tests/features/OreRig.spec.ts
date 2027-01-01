import { registerPoint } from '@/models/terrain/GeologyRegistration';
import { oreInActiveChart, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { oreWorkPlan } from '@/models/terrain/OreWorkPlan';
import { NullEngine, Quaternion, Scene, Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { retractOreRig, updateOreRig } from '@/models/building/OreRig';
import { ensureAuger } from '@/models/building/BackhoeRig';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import { drillPose } from '@/models/machines/OreDrill';
import { newProduction, type ProductionSite } from '@/models/machines/Production';
import { candidatesNear, discoverOre, newOreState } from '@/models/terrain/UndergroundOre';
import { excavatorWorkEligible } from '@/services/MachineActivity';
import WorldManager from '@/models/terrain/WorldManager';

it('withdraws the real cutter before folding and redeploys continuously from the compact endpoint', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const seam = candidatesNear({ x: 600, y: 0, z: 4608 }, 48, () => 0)[0];
    const origin = { x: seam.center.x - 8, y: 0, z: seam.center.z - 6 };
    const site: ProductionSite = {
      id: 'retract',
      blueprintId: 'excavator_01',
      position: { x: 0, y: 0, z: 0 },
      globalPosition: origin,
    };
    const state = newProduction();
    state.ore = discoverOre(newOreState(), [seam]);
    const deposit = state.ore.deposits[seam.id];
    const unit = {
      progress: 4,
      batches: 0,
      stock: {},
      oreDepositId: seam.id,
      oreCursor: 2,
      drill: { phase: 'boring' as const, travel: 1, stroke: 2 },
    };
    const root = createProceduralBuilding('excavator', 'placed_retract', scene);
    root.position.copyFrom(WorldManager.toEngine(new Vector3(origin.x, origin.y, origin.z)));
    root.rotationQuaternion = Quaternion.RotationYawPitchRoll(-0.7, 0, 0);
    const drive = scene.getTransformNodeByName('placed_retract_auger_drive')!;
    const crawler = scene.getTransformNodeByName('placed_retract_crawler')!;
    ensureAuger(drive);
    // Finish the current visual feed interval before recording the fully
    // extended reference; redeployment also consumes simulation time.
    updateOreRig(drive, site, unit, deposit, 1);
    const cap = scene.getMeshByName('placed_retract_ore_head')!;
    const tip = () =>
      Vector3.TransformCoordinates(new Vector3(0, -0.65, 0), drive.computeWorldMatrix(true));
    // World-space matrices use Float32 at kilometre coordinates; allow 2 mm.
    const before = JSON.stringify({ unit, deposit }),
      extended = tip(),
      body = crawler.position.clone();
    const boreAxis = Vector3.TransformNormal(
      Vector3.Up(),
      drive.computeWorldMatrix(true)
    ).normalize();
    expect(Vector3.Distance(extended, drillPose(site, deposit, unit)!.tip)).toBeLessThan(0.002);
    expect(retractOreRig(drive, 0)).toBe(true);
    expect(Vector3.Distance(tip(), extended)).toBeLessThan(0.002);
    retractOreRig(drive, 0.25);
    expect(Vector3.Distance(tip(), extended)).toBeGreaterThan(0.1);
    expect(Vector3.Cross(tip().subtract(extended), boreAxis).length()).toBeLessThan(0.002);
    expect(crawler.position.equalsWithEpsilon(body)).toBe(true);
    const held = tip();
    for (let i = 0; i < 10; i++) retractOreRig(drive, 0.25);
    expect(Vector3.Distance(tip(), held)).toBeLessThan(0.002);
    const originalHead = cap.position.clone();
    retractOreRig(drive, 0.65);
    expect(Vector3.Distance(cap.position, originalHead)).toBeGreaterThan(0.1);
    expect(crawler.position.equalsWithEpsilon(body)).toBe(true);
    retractOreRig(drive, 0.99999);
    const almost = tip(),
      almostHead = cap.getAbsolutePosition().clone();
    retractOreRig(drive, 1);
    expect(Vector3.Distance(tip(), almost)).toBeLessThan(0.002);
    expect(Vector3.Distance(cap.getAbsolutePosition(), almostHead)).toBeLessThan(0.002);
    expect(drive.parent).toBe(root);
    expect(drive.position.asArray()).toEqual([0, 1.6, 1.45]);
    const compact = tip();
    retractOreRig(drive, 1);
    expect(Vector3.Distance(tip(), compact)).toBeLessThan(0.002);
    drive.metadata = { ...drive.metadata, oreRedeploy: true };
    updateOreRig(drive, site, unit, deposit, 0);
    expect(Vector3.Distance(tip(), compact)).toBeLessThan(0.002);
    expect(drive.metadata.oreRedeploy).toBeUndefined();
    for (let i = 0; i < 31; i++) updateOreRig(drive, site, unit, deposit, 0.1);
    expect(Vector3.Distance(tip(), extended)).toBeLessThan(0.002);
    const second = tip();
    retractOreRig(drive, 0);
    expect(Vector3.Distance(tip(), second)).toBeLessThan(0.002);
    expect(JSON.stringify({ unit, deposit })).toBe(before);
    const freshRoot = createProceduralBuilding('excavator', 'placed_fresh', scene);
    freshRoot.position.copyFrom(root.position);
    const fresh = scene.getTransformNodeByName('placed_fresh_auger_drive')!;
    ensureAuger(fresh);
    fresh.metadata = { ...fresh.metadata, oreRedeploy: true };
    const docked = fresh.computeWorldMatrix(true).getTranslation().clone();
    updateOreRig(fresh, site, unit, deposit, 0);
    expect(Vector3.Distance(fresh.computeWorldMatrix(true).getTranslation(), docked)).toBeLessThan(
      0.002
    );
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('keeps the Terr-C dock fixed and drives the rotating cutter through the assigned stroke', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const seam = candidatesNear({ x: 600, y: 0, z: 4608 }, 48, () => 0)[0];
    const origin = { x: seam.center.x - 8, y: 0, z: seam.center.z - 6 };
    const site: ProductionSite = {
      id: 'c',
      blueprintId: 'excavator_01',
      position: { x: 0, y: 0, z: 0 },
      globalPosition: origin,
    };
    const state = newProduction();
    state.ore = discoverOre(newOreState(), [seam]);
    const vein = state.ore.deposits[seam.id];
    state.units.c = {
      progress: 0,
      batches: 0,
      stock: {},
      oreDepositId: seam.id,
      oreCursor: 2,
      drill: { phase: 'outbound', travel: 0.5 },
    };
    const unit = state.units.c;
    const root = createProceduralBuilding('excavator', 'placed_c', scene);
    root.rotationQuaternion = Quaternion.RotationYawPitchRoll(-1.05, 0, 0);
    root.position.copyFrom(WorldManager.toEngine(new Vector3(origin.x, origin.y, origin.z)));
    const drive = scene.getTransformNodeByName('placed_c_auger_drive'),
      body = scene.getTransformNodeByName('placed_c_crawler');
    if (!drive || !body) throw Error('Missing crawler');
    ensureAuger(drive);
    const tip = () =>
      Vector3.TransformCoordinates(new Vector3(0, -0.65, 0), drive.computeWorldMatrix(true));
    const pose = () => {
      const planned = drillPose(site, vein, unit);
      if (!planned) throw Error('Missing ore pose');
      return planned;
    };
    const render = (dt: number) => updateOreRig(drive, site, unit, vein, dt);
    const start = root.position.clone();
    render(0.5);
    expect(body.position.z ** 2 + body.position.x ** 2).toBeCloseTo(0.65 ** 2);
    unit.drill = { phase: 'boring', travel: 1, stroke: 2 };
    unit.progress = 4;
    render(1);
    const dock = scene.getMeshByName('placed_c_ore_dock');
    if (!dock) throw Error('Missing dock');
    dock.computeWorldMatrix(true);
    expect(Vector3.Distance(dock.getAbsolutePosition(), root.getAbsolutePosition())).toBeLessThan(
      1e-4
    );
    expect(Vector3.Distance(tip(), pose().tip)).toBeLessThan(0.002);
    drive.rotation.y += 1.1;
    render(0);
    expect(Vector3.Distance(tip(), pose().tip)).toBeLessThan(0.002);
    unit.progress = 0;
    unit.drill = { phase: 'return', travel: 1, item: vein.itemId, stroke: 2 };
    vein.spent = vein.capacity;
    expect(excavatorWorkEligible(site, state)).toBe(true);
    render(0.1);
    const payload = scene.getMeshByName('placed_c_ore_cargo');
    if (!payload) throw Error('Missing payload');
    expect(payload.isEnabled()).toBe(true);
    const stopped = tip();
    for (let i = 0; i < 20; i++) render(0);
    expect(Vector3.Distance(tip(), stopped)).toBeLessThan(1e-4);
    expect(unit.stock).toEqual({});
    unit.goalDrill = { owner: 'replicator', held: true };
    delete unit.drill.item;
    expect(excavatorWorkEligible(site, state)).toBe(true);
    const before = body.position.length();
    render(0.1);
    expect(body.position.length()).toBeLessThan(before);
    expect(payload.isEnabled()).toBe(false);
    delete unit.drill;
    render(0);
    expect(retractOreRig(drive, 0.5)).toBe(false); // The idle front auger uses the simple lift.
    expect(payload.isEnabled()).toBe(false);
    expect(root.position.equals(start)).toBe(true);
    expect(body.position.x).toBe(0);
    expect(body.position.z).toBe(0);
    expect(dock.isEnabled()).toBe(true);
    vein.spent = 0;
    expect(excavatorWorkEligible(site, state)).toBe(false);
    delete unit.oreDepositId;
    expect(excavatorWorkEligible(site, state)).toBe(false);
    updateOreRig(drive, site, unit, undefined, 0);
    expect(dock.isEnabled()).toBe(false);
    expect(drive.position.asArray()).toEqual([0, 0.7, 1.45]);
    root.dispose();
    expect(scene.meshes).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it.each(['north', 'south'] as const)(
  'keeps the tracked drill plan on a registered raster vein viewed in %s without changing its reserve',
  (chart) => {
    const old = WorldManager.getGlobalPlayerPosition(),
      oldChart = WorldManager.terrainChart;
    try {
      WorldManager.setGlobalPlayerPosition(
        new Vector3(1000, 0, chart === 'north' ? 1276 : 7940),
        chart
      );
      const center = { x: 1000, y: -8, z: chart === 'north' ? 1284 : 7932 };
      const deposit = {
        id: 'retained',
        itemId: 'iron_ore' as const,
        frame: 'raster' as const,
        center,
        surfaceY: 0,
        radius: 3.75,
        capacity: 48,
        spent: 7,
        registration: registerPoint('retained', center, 'raster', 0),
      };
      const before = JSON.stringify(deposit),
        active = oreInActiveChart(deposit);
      const nativeDock = { x: active.x - 8, y: 0, z: active.z - 6 };
      const engineDock = orePointToEngine(nativeDock);
      const site = {
        id: 'tracked',
        blueprintId: 'excavator_01',
        position: engineDock,
        globalPosition: { ...WorldManager.terrainToGlobal(nativeDock), y: 0 },
      };
      const unit = {
        progress: 2,
        batches: 0,
        stock: {},
        oreCursor: 2,
        oreDepositId: deposit.id,
        drill: { phase: 'boring' as const, travel: 1, stroke: 2 },
      };
      const pose = drillPose(site, deposit, unit);
      expect(pose).toBeDefined();
      const expected = orePointToEngine(
        oreWorkPlan(nativeDock, { ...deposit, center: active }).stroke(2)!.center
      );
      expect(
        Vector3.Distance(new Vector3(pose!.tip.x, pose!.tip.y, pose!.tip.z), expected)
      ).toBeLessThan(1e-7);
      expect(JSON.stringify(deposit)).toBe(before);
    } finally {
      WorldManager.setGlobalPlayerPosition(old, oldChart);
    }
  }
);
