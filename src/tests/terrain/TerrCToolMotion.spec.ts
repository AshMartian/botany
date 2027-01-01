import { poseTerrCBody } from '@/models/building/TerrCBodyPose';
import { buildTerrCTracks, TerrCTrackMotion } from '@/models/building/TerrCTracks';
import { expect, it } from 'vitest';
import {
  Quaternion,
  NullEngine,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { buildBackhoe, poseBackhoeContact } from '@/models/building/BackhoeRig';
import { TerrCToolMotion, TERR_C_TRAVEL_CONTACT } from '@/services/TerrCToolMotion';
import { MINE_WIDTH } from '@/models/terrain/MinePath';
import { QUARRY_WORK_CLEARANCE } from '@/models/terrain/QuarryPlan';
import { BACKHOE_HOPPER } from '@/models/terrain/BackhoeMotion';
it.each([false, true])('folds around the mast without a near-axis swivel, loaded=%s', loaded => {
  const e = new NullEngine(), s = new Scene(e), r = new TransformNode('C', s),
    m = new StandardMaterial('metal', s);
  try {
    const rig = buildBackhoe(r, 'C', m, m), drive = new TransformNode('drive', s);
    poseBackhoeContact(rig, new Vector3(BACKHOE_HOPPER.x, BACKHOE_HOPPER.y, BACKHOE_HOPPER.z), 1);
    const tool = new TerrCToolMotion(rig, drive, 'bucket', 0);
    if (loaded) tool.acceptReceipt('held-cut', .7);
    let yaw = rig.root.rotation.y, peak = 0, radius = Infinity;
    for (let i = 1; i <= 190; i++) {
      tool.update('drill', false, true, 1, i / 60, 1 / 60);
      const next = rig.root.rotation.y;
      peak = Math.max(peak, Math.abs(Math.atan2(Math.sin(next-yaw), Math.cos(next-yaw))) * 60);
      yaw = next;
      if (tool.motion?.stage === 'return') radius = Math.min(radius,
        Math.hypot(tool.motion.contact.x-rig.root.position.x,
          tool.motion.contact.z-rig.root.position.z));
    }
    expect(peak).toBeLessThan(3.6);
    expect(radius).toBeGreaterThan(.65);
    expect(tool.active).toBe('drill');
  } finally { s.dispose(); e.dispose(); }
});
// These are the fixed mast's material bounds in the chassis frame, from
// IndustrialModels.excavator. Test actual bucket vertices, not contact radius:
// the former inboard arc put a tooth inside this box at fold fraction 0.42.
it.each([
  { label: 'hopper empty', loaded: false, heading: undefined },
  { label: 'hopper loaded', loaded: true, heading: undefined },
  ...[-170, -90, 0, 90, 170].map(heading => ({
    label: 'raised heading ' + heading, loaded: false, heading,
  })),
])('keeps bucket steel outside the fixed mast during outboard fold: $label', ({ loaded, heading }) => {
  const e = new NullEngine(), s = new Scene(e), root = new TransformNode('C', s),
    material = new StandardMaterial('steel', s);
  try {
    const rig = buildBackhoe(root, 'C', material, material), drive = new TransformNode('drive', s);
    const angle = ((heading ?? 0) * Math.PI) / 180;
    const start = heading === undefined
      ? new Vector3(BACKHOE_HOPPER.x, BACKHOE_HOPPER.y, BACKHOE_HOPPER.z)
      : new Vector3(rig.root.position.x + Math.sin(angle) * 4, 2.8,
          rig.root.position.z + Math.cos(angle) * 4);
    poseBackhoeContact(rig, start, 1);
    const tool = new TerrCToolMotion(rig, drive, 'bucket', 0);
    if (loaded) tool.acceptReceipt('accepted-cut', .7);
    let sampled = 0;
    for (let frame = 1; frame <= 190; frame++) {
      tool.update('drill', false, true, 1, frame / 60, 1 / 60);
      if (tool.motion?.stage !== 'return') continue;
      sampled++;
      const inverse = root.computeWorldMatrix(true).clone().invert();
      for (const mesh of rig.bucket.getChildMeshes()) {
        const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
        const matrix = mesh.computeWorldMatrix(true).multiply(inverse);
        for (let i = 0; i < positions.length; i += 3) {
          const point = Vector3.TransformCoordinates(Vector3.FromArray(positions, i), matrix);
          const inside = point.x > -.19 + 1e-4 && point.x < .19 - 1e-4 &&
            point.y > 1.07 + 1e-4 && point.y < 2.66 - 1e-4 &&
            point.z > .425 + 1e-4 && point.z < .875 - 1e-4;
          expect(inside, `${mesh.name} frame ${frame}: ${point.asArray()}`).toBe(false);
        }
      }
    }
    expect(sampled).toBeGreaterThan(60);
  } finally { s.dispose(); e.dispose(); }
});

it('finishes an accepted load, stows, then exchanges hardware; pause cannot advance the exchange', () => {
  const e = new NullEngine(),
    s = new Scene(e),
    r = new TransformNode('C', s),
    m = new StandardMaterial('metal', s);
  try {
    const rig = buildBackhoe(r, 'C', m, m),
      drive = new TransformNode('C_auger_drive', s);
    drive.parent = r;
    drive.position.set(0, 0.7, 1.45);
    poseBackhoeContact(rig, new Vector3(0, -1, 4), 1);
    rig.root.metadata.bucketLoad = 1;
    const tool = new TerrCToolMotion(rig, drive, 'bucket', 0);
    tool.acceptReceipt('cut:1', 0.7);
    tool.update('drill', false, true, 1, 0.1, 0.1);
    expect(tool.active).toBe('bucket');
    const before = rig.root.metadata.contact;
    for (let i = 0; i < 50; i++) tool.update('drill', false, false, 1, 0.1, 0.1);
    expect(rig.root.metadata.contact).toEqual(before);
    let sawPour = false;
    for (let i = 2; i <= 31; i++) {
      tool.update('drill', false, true, 1, i / 10, 0.1);
      if (tool.motion?.stage === 'unload') sawPour = true;
    }
    expect(sawPour).toBe(true);
    expect(tool.active).toBe('drill');
    expect(rig.root.isEnabled()).toBe(true); // Parked boom remains physically present while the front auger works.
    expect(drive.isEnabled()).toBe(true);
    expect(tool.receiptPending).toBe(false);
    for (let i = 32; i <= 40; i++) tool.update('drill', false, true, 1, i / 10, 0.1);
    expect(tool.stage).toBe('working');
    expect(drive.position.y).toBeCloseTo(0.7);
  } finally {
    s.dispose();
    e.dispose();
  }
});
it('reconstructs a safe in-transit pose and freezes with a stopped simulation clock', () => {
  const e = new NullEngine(),
    s = new Scene(e),
    r = new TransformNode('C', s),
    m = new StandardMaterial('metal', s);
  try {
    const rig = buildBackhoe(r, 'C', m, m),
      drive = new TransformNode('drive', s);
    const tool = new TerrCToolMotion(rig, drive, 'bucket', 10, true);
    tool.update('bucket', true, true, 1, 10, 0.1);
    expect(rig.root.metadata.contact).toEqual({
      x: TERR_C_TRAVEL_CONTACT.x,
      y: TERR_C_TRAVEL_CONTACT.y,
      z: TERR_C_TRAVEL_CONTACT.z,
    });
    // A tucked wrist alone cannot prove travel clearance: evaluate the entire
    // boom, stick, bucket and real hydraulic batches against the mine envelope.
    for (const mesh of rig.root.getChildMeshes()) {
      mesh.computeWorldMatrix(true);
      for (const p of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThan(QUARRY_WORK_CLEARANCE);
        expect(Math.abs(p.x)).toBeLessThan(MINE_WIDTH / 2);
      }
    }
    for (let i = 0; i < 100; i++) tool.update('drill', false, true, 1, 10, 0.1);
    expect(tool.stage).not.toBe('working');
    expect(tool.active).toBe('bucket');
  } finally {
    s.dispose();
    e.dispose();
  }
});

it('moves tread shoes only with real translation or turning, and reverses with the chassis', () => {
  const e = new NullEngine(),
    s = new Scene(e),
    r = new TransformNode('crawler', s),
    m = new StandardMaterial('m', s);
  try {
    const belt = buildTerrCTracks(r, 'C', m),
      motion = new TerrCTrackMotion(r, belt);
    motion.update();
    for (let i = 0; i < 100; i++) motion.update();
    expect(belt.thinInstanceCount).toBe(44);
    expect(belt.metadata.leftTravel).toBe(0);
    expect(belt.metadata.rightTravel).toBe(0);
    r.position.z = 0.5;
    motion.update();
    expect(belt.metadata.leftTravel).toBeCloseTo(0.5);
    expect(belt.metadata.rightTravel).toBeCloseTo(0.5);
    r.position.z = 0;
    motion.update();
    expect(belt.metadata.leftTravel).toBeCloseTo(0);
    r.rotation.y = 0.1;
    motion.update();
    expect(belt.metadata.leftTravel).toBeCloseTo(0.09);
    expect(belt.metadata.rightTravel).not.toBeCloseTo(0.09);
    r.rotation.y = 1.2;
    motion.update();
    expect(belt.metadata.leftTravel).toBeCloseTo(1.08);
    const beforeGap = belt.metadata.leftTravel;
    r.position.addInPlace(new Vector3(Math.sin(1.2) * 8, 0, Math.cos(1.2) * 8));
    motion.update();
    expect(belt.metadata.leftTravel).not.toBeCloseTo(beforeGap);
    const beforeWarp = belt.metadata.leftTravel;
    r.position.x += 1000;
    motion.update();
    expect(belt.metadata.leftTravel).toBe(beforeWarp);
  } finally {
    s.dispose();
    e.dispose();
  }
});

it('reconstructs saved remote pose once, freezes on a stopped clock and bounds powered movement', () => {
  const e = new NullEngine(),
    s = new Scene(e),
    r = new TransformNode('body', s),
    rotation = Quaternion.RotationYawPitchRoll(1.2, 0, 0);
  try {
    const saved = new Vector3(1000, -12, 700);
    poseTerrCBody(r, saved, rotation, 100, 0.016, true, false);
    expect(r.position.equalsWithEpsilon(saved)).toBe(true);
    expect(r.rotationQuaternion!.equalsWithEpsilon(rotation)).toBe(true);
    const target = saved.add(new Vector3(6, 0, 0));
    for (let i = 0; i < 100; i++)
      poseTerrCBody(r, target, Quaternion.Identity(), 100, 0.016, true, false);
    expect(r.position.equalsWithEpsilon(saved)).toBe(true);
    poseTerrCBody(r, target, Quaternion.Identity(), 101, 1, false, false);
    poseTerrCBody(r, target, Quaternion.Identity(), 101, 1, true, false);
    expect(r.position.equalsWithEpsilon(saved)).toBe(true);
    poseTerrCBody(r, target, Quaternion.Identity(), 102, 0.5, true, false);
    expect(Vector3.Distance(r.position, saved)).toBeLessThanOrEqual(1.000001);
    const held = r.position.clone();
    poseTerrCBody(r, target, Quaternion.Identity(), 103, 1, true, true);
    expect(r.position.equalsWithEpsilon(held)).toBe(true);
  } finally {
    s.dispose();
    e.dispose();
  }
});
it('finishes a durable-duration stow at one frame per second before acknowledging travel', () => {
  const e = new NullEngine(),
    s = new Scene(e),
    r = new TransformNode('C', s),
    m = new StandardMaterial('m', s);
  try {
    const rig = buildBackhoe(r, 'C', m, m),
      drive = new TransformNode('drive', s),
      tool = new TerrCToolMotion(rig, drive, 'bucket', 0);
    for (let t = 1; t <= 3; t++) tool.update('bucket', true, true, 1, t, 1);
    expect(tool.stage).toBe('travel');
    expect(rig.root.metadata.contact).toEqual({
      x: TERR_C_TRAVEL_CONTACT.x,
      y: TERR_C_TRAVEL_CONTACT.y,
      z: TERR_C_TRAVEL_CONTACT.z,
    });
  } finally {
    s.dispose();
    e.dispose();
  }
});
