import { registerPoint } from '@/models/terrain/GeologyRegistration';
import { oreInActiveChart, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { oreWorkPlan } from '@/models/terrain/OreWorkPlan';
import { NullEngine, Quaternion, Scene, Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { updateOreRig } from '@/models/building/OreRig';
import { ensureAuger } from '@/models/building/BackhoeRig';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import { drillPose } from '@/models/machines/OreDrill';
import { newProduction, type ProductionSite } from '@/models/machines/Production';
import { candidatesNear, discoverOre, newOreState } from '@/models/terrain/UndergroundOre';
import { excavatorWorkEligible } from '@/services/MachineActivity';
import WorldManager from '@/models/terrain/WorldManager';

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
