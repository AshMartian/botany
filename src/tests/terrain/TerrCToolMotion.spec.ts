import { buildTerrCTracks, TerrCTrackMotion } from '@/models/building/TerrCTracks';
import { expect, it } from 'vitest';
import { NullEngine, Scene, StandardMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import { buildBackhoe, poseBackhoeContact } from '@/models/building/BackhoeRig';
import { TerrCToolMotion, TERR_C_TRAVEL_CONTACT } from '@/services/TerrCToolMotion';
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
    expect(rig.root.isEnabled()).toBe(false);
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
  } finally {
    s.dispose();
    e.dispose();
  }
});
