import {
  DirectionalLight,
  Engine,
  FreeCamera,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { buildIndustrial, buildWheels } from '@/models/building/IndustrialModels';
import { updateCargo } from '@/models/building/RoverCargo';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import WorldManager from '@/models/terrain/WorldManager';

// Hold the camera and light fixed relative to the suspension. A different
// highlight from the sun would otherwise look like moving dirt in a pixel diff.
export async function compareRoverFinish() {
  const canvas = document.createElement('canvas');
  canvas.width = 896;
  canvas.height = 560;
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true });
  const scene = new Scene(engine);
  const rig = new TransformNode('rig', scene);
  const origin = WorldManager.getGlobalPlayerPosition();
  const load = (id: string) => {
    const prefix = 'placed_' + id;
    const truck = new TransformNode(prefix + '_root', scene);
    truck.parent = rig;
    buildIndustrial(truck, prefix, 'hauler');
    buildWheels(truck, prefix);
    updateCargo(truck, id, undefined, { itemId: 'iron', quantity: 4, remaining: 0 });
    return truck;
  };
  try {
    setSurfaceQuality(scene, 'high');
    const camera = new FreeCamera('chase', new Vector3(3.7, 3.4, -2.45), scene);
    camera.fov = 0.65;
    camera.setTarget(new Vector3(0, 0.89, -0.06));
    camera.parent = rig;
    const light = new DirectionalLight('key', new Vector3(-0.68, -1, 0.6), scene);
    light.intensity = 4;
    light.parent = rig;
    const truck = load('green');
    await scene.whenReadyAsync();
    const frame = async () => {
      scene.render();
      return (await engine.readPixels(0, 0, canvas.width, canvas.height)) as Uint8Array;
    };
    const first = await frame();
    const compare = async (x = 0, z = 0, yaw = 0, pitch = 0, roll = 0) => {
      rig.position.set(x, 0, z);
      rig.rotationQuaternion = Quaternion.FromEulerAngles(pitch, yaw, roll);
      const next = await frame();
      let changed = 0;
      for (let i = 0; i < first.length; i += 4) {
        // Ignore subpixel differences from floating-point matrix operations.
        for (let k = i; k < i + 3; k++) {
          if (Math.abs(next[k] - first[k]) <= 6) continue;
          changed++;
          break;
        }
      }
      return changed / (canvas.width * canvas.height);
    };
    const motion = {
      oneFrame: await compare(2 / 30),
      drive: await compare(13, 26),
      turn: await compare(0, 0, Math.PI / 2),
      slope: await compare(22, 16, 0.96, 0.217, -0.171),
    };
    WorldManager.setGlobalPlayerPosition(new Vector3(8234, 0, 2504));
    const recenter = await compare();
    truck.dispose(false, true);
    const restored = load('green');
    await scene.whenReadyAsync();
    const reload = await compare();
    restored.dispose(false, true);
    load('blue');
    await scene.whenReadyAsync();
    return { sameTruck: { ...motion, recenter, reload }, anotherTruck: await compare() };
  } finally {
    WorldManager.setGlobalPlayerPosition(origin);
    engine.dispose();
  }
}
