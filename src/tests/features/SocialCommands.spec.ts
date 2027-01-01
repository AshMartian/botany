import { sharedPlayerPose } from '@/services/shared/SharedPlayerPose';
import { DEFAULT_FLIGHT_PROFILE } from '@/models/starship/PlanetFlightConfig';
import { localPositionToPlanet, planetVectorToAddress } from '@/models/starship/PlanetFlight';
import { NullEngine, Scene, Mesh, TransformNode, Quaternion, Vector3 } from '@babylonjs/core';
import { resetCharacterRig } from '@/models/common/character/RigOrigin';
import { expect, it, vi } from 'vitest';
import { chatCommand } from '@/services/shared/ChatCommands';
import {
  emoteSlot,
  startSocial,
  stopSocial,
  savePersonalAppearance,
  socialState,
} from '@/services/shared/SocialClient';
import { emoteAngles } from '@/services/shared/EmotePose';
import { presenceDistance } from '@/services/shared/SpatialPresence.mjs';
const players = [
  { id: 'crew-1', name: 'Iron Finch' },
  { id: 'crew-2', name: 'Ridge' },
];
it('keeps acknowledged personal edits when an older roster echo arrives', async () => {
  let worker: any;
  const commands: any[] = [];
  vi.stubGlobal(
    'Worker',
    class {
      onmessage: any;
      constructor() {
        worker = this;
      }
      postMessage(message: any) {
        if (message.type === 'command') commands.push(message);
      }
      terminate() {}
    }
  );
  try {
    startSocial(
      { code: 'FIXTURE', playerId: 'crew-1', token: 'fixture', connection: 'fixture' } as any,
      () => undefined
    );
    const roster = () =>
      worker.onmessage({
        data: { type: 'roster', players: [{ ...players[0], appearance: { width: 100 } }] },
      });
    expect(socialState.profileReady).toBe(false);
    await expect(savePersonalAppearance({ width: 130 }, {})).rejects.toThrow(
      'Robot design is still loading. Try again.'
    );
    expect(commands).toHaveLength(0);
    roster();
    expect(socialState.profileReady).toBe(true);
    const first = savePersonalAppearance({ width: 130 }, {});
    await vi.waitFor(() => expect(commands).toHaveLength(1));
    worker.onmessage({ data: { type: 'reply', serial: commands[0].serial, result: { ok: true } } });
    await first;
    roster();
    expect(socialState.appearance?.width).toBe(130);
    const next = savePersonalAppearance({ height: 110 }, {});
    await vi.waitFor(() => expect(commands).toHaveLength(2));
    expect(commands[1].input.appearance).toMatchObject({ width: 130, height: 110 });
    worker.onmessage({ data: { type: 'reply', serial: commands[1].serial, result: { ok: true } } });
    await next;
  } finally {
    stopSocial();
    vi.unstubAllGlobals();
  }
});
it('resolves quoted callsigns, explicit channels and emotes without implicit goals', () => {
  expect(chatCommand('/w "Iron Finch" hi', 'global', players)).toEqual({
    channel: 'dm',
    target: 'crew-1',
    text: 'hi',
  });
  expect(chatCommand('/local hello', 'global', players)).toEqual({
    channel: 'local',
    target: undefined,
    text: 'hello',
  });
  expect(chatCommand('/emote wave', 'global', players)).toEqual({ emote: 'wave' });
  expect(chatCommand('/goal Ridge build a solar array', 'global', players)).toMatchObject({
    channel: 'dm',
    target: 'crew-2',
    kind: 'agent-control',
    control: { action: 'set-goal', objective: 'build a solar array' },
  });
  expect(chatCommand('/goal "Iron Finch" --pause', 'global', players)).toMatchObject({
    control: { action: 'pause' },
  });
  expect(
    chatCommand('/w Ridge /goal plain message', 'global', players).hasOwnProperty('kind')
  ).toBe(false);
  expect(() =>
    chatCommand('/w Ridge hi', 'global', [...players, { id: 'crew-3', name: 'Ridge' }])
  ).toThrow('several');
  expect(
    chatCommand('/w crew-1 hi', 'global', [...players, { id: 'crew-3', name: 'crew-1' }])
  ).toMatchObject({ target: 'crew-1', text: 'hi' });
});
it('maps six clockwise radial sectors with a neutral cancellation zone', () => {
  expect(emoteSlot(0, 0)).toBe(-1);
  expect(emoteSlot(0, -1)).toBe(0);
  expect(emoteSlot(1, -0.5)).toBe(1);
  expect(emoteSlot(1, 0.5)).toBe(2);
  expect(emoteSlot(0, 1)).toBe(3);
  expect(emoteSlot(-1, 0.5)).toBe(4);
  expect(emoteSlot(-1, -0.5)).toBe(5);
  for (const id of ['wave', 'nod', 'sit', 'dance', 'moonwalk', 'cheer'] as const)
    for (const angle of Object.values(emoteAngles(id, 0.5)))
      expect(angle.every(Number.isFinite)).toBe(true);
});
it('keeps nearby crew together across raster wrap and around the polar chart', () => {
  expect(presenceDistance({ x: 18430, z: 3000 }, { x: 2, z: 3000 })).toBe(4);
  expect(
    presenceDistance({ x: 0, z: 20, chart: 'north' }, { x: 9216, z: 20, chart: 'north' })
  ).toBeCloseTo(40);
  expect(
    presenceDistance({ x: 0, z: 9196, chart: 'south' }, { x: 9216, z: 9196, chart: 'south' })
  ).toBeCloseTo(40);
});

it('keeps the loader mirror outside the armature bind frame', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const root = new Mesh('loader-root', scene);
    root.scaling.z = -1;
    const body = new Mesh('Body', scene);
    body.parent = root;
    body.position.set(0.019, 0.091, 0.006);
    const armature = new TransformNode('SKELET', scene);
    armature.parent = body;
    armature.scaling.setAll(0.01116444);
    armature.rotationQuaternion = Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2);
    resetCharacterRig(root, body);
    expect(body.scaling.x * body.scaling.y * body.scaling.z).toBeLessThan(0);
    expect(armature.scaling.x).toBeGreaterThan(0);
    expect(armature.scaling.y).toBeGreaterThan(0);
    expect(armature.scaling.z).toBeGreaterThan(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('reports the pilot geographic subpoint instead of inertial body coordinates', () => {
  const ground = { x: 15000, y: 8000, z: 6000, yaw: 0.4, chart: 'raster' as const };
  const environment = { ...DEFAULT_FLIGHT_PROFILE, anchor: { x: 0, y: 250, z: 0 } };
  const flight = { position: { x: 12000, y: 8000, z: 5000 } } as any;
  const anchor = { x: 4000, z: 3000 };
  const ship = {
    piloting: true,
    flight,
    flightEnvironment: environment,
    flightGeographicAnchor: anchor,
  };
  const expected = planetVectorToAddress(
    localPositionToPlanet(flight.position, environment),
    anchor,
    environment.planet
  );
  const pose = sharedPlayerPose(ground, ship);
  expect(pose.x).toBeCloseTo(expected.x);
  expect(pose.z).toBeCloseTo(expected.z);
  expect(pose.x).not.toBe(ground.x);
  expect(pose.y).toBeCloseTo(expected.altitude + 250);
  expect(sharedPlayerPose(ground, { ...ship, piloting: false })).toBe(ground);
});
