import {
  Color3,
  Constants,
  Mesh,
  MeshBuilder,
  Quaternion,
  StandardMaterial,
  Vector3,
  type Camera,
  type Scene,
} from '@babylonjs/core';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { floodlightPose } from '@/models/building/FloodlightModel';
import type { FloodlightSettings } from '@/models/building/FloodlightSpec';
import type { PlacedBuildingData } from '@/stores/buildingStore';

// One transform for the scene, label exclusion and accessible hit target.
export function beamEndpoints(
  site: Pick<PlacedBuildingData, 'position' | 'rotation'>,
  settings: FloodlightSettings
) {
  const { origin, aim } = floodlightPose(settings);
  const yaw = rotationYaw(site.rotation),
    cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  const world = (point: Vector3) =>
    new Vector3(
      site.position.x + point.x * cos + point.z * sin,
      site.position.y + point.y,
      site.position.z - point.x * sin + point.z * cos
    );
  return { head: world(origin), target: world(aim) };
}

// An open hoop and four outward arrowheads. No plate or transparent quad
// across the lens. The parts share a single draw and face the drone.
function buildHandle(scene: Scene) {
  const hoop = MeshBuilder.CreateTorus(
    'grip',
    { diameter: 24, thickness: 2.4, tessellation: 32 },
    scene
  );
  hoop.rotation.x = Math.PI / 2;
  const pieces = [hoop];
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    const tip = MeshBuilder.CreateCylinder(
      'tip',
      { diameterTop: 0, diameterBottom: 9, height: 7, tessellation: 12 },
      scene
    );
    tip.rotation.z = angle;
    tip.position.set(-16 * Math.sin(angle), 16 * Math.cos(angle), 0);
    pieces.push(tip);
  }
  const handle = Mesh.MergeMeshes(pieces, true)!;
  handle.name = 'floodlight-grip';
  handle.rotationQuaternion = Quaternion.Identity();
  return handle;
}

function pixelSize(camera: Camera, at: Vector3, height: number) {
  const depth = Vector3.TransformCoordinates(at, camera.getViewMatrix()).z;
  return Math.abs((2 * depth) / (height * camera.getProjectionMatrix().m[5]));
}

// Place the grip in the plane through the lens, clear of the selected housing.
// A short stem keeps it connected even when viewed directly from above.
export function gripPosition(
  camera: Camera,
  head: Vector3,
  height: number,
  dx: number,
  dy: number
) {
  const offset = new Vector3(dx, -dy, 0).scaleInPlace(pixelSize(camera, head, height));
  return head.add(Vector3.TransformNormal(offset, camera.getWorldMatrix()));
}

export type BeamControl = ReturnType<typeof beamEndpoints> & { grip: Vector3 };

export function createFloodlightGizmo(scene: Scene) {
  const handle = buildHandle(scene);
  const target = MeshBuilder.CreateTorus(
    'floodlight-target',
    {
      diameter: 19,
      thickness: 2.2,
      tessellation: 28,
    },
    scene
  );
  const beam = MeshBuilder.CreateDashedLines(
    'floodlight-guide',
    {
      points: [Vector3.Zero(), Vector3.Up()],
      dashNb: 10,
      dashSize: 2,
      gapSize: 3,
      updatable: true,
    },
    scene
  );
  const stem = MeshBuilder.CreateLines(
    'floodlight-stem',
    {
      points: [Vector3.Zero(), Vector3.Up()],
      updatable: true,
    },
    scene
  );
  const idle = new Color3(0.6, 0.97, 1),
    highlight = new Color3(1, 0.8, 0.3);
  const material = new StandardMaterial('floodlight-control', scene);
  material.disableLighting = true;
  material.disableDepthWrite = true;
  material.depthFunction = Constants.ALWAYS;
  material.fogEnabled = false;
  handle.material = target.material = material;
  for (const mesh of [handle, beam, target, stem]) {
    mesh.isPickable = false;
    mesh.renderingGroupId = 3;
    mesh.setEnabled(false);
  }
  return {
    update(points: BeamControl | undefined, height: number, active: boolean) {
      const camera = scene.activeCamera;
      const visible = !!points && !!camera && height > 0;
      handle.setEnabled(visible);
      stem.setEnabled(visible);
      if (!points || !camera || !visible) {
        beam.setEnabled(false);
        target.setEnabled(false);
        return;
      }
      const { head, grip, target: end } = points;
      handle.position.copyFrom(grip);
      handle.rotationQuaternion!.copyFrom(camera.absoluteRotation);
      handle.scaling.setAll(pixelSize(camera, head, height));
      material.emissiveColor.copyFrom(active ? highlight : idle);
      stem.color.copyFrom(material.emissiveColor);
      const trim = (20 * handle.scaling.x) / Vector3.Distance(grip, head);
      MeshBuilder.CreateLines(
        'floodlight-stem',
        { points: [head, Vector3.Lerp(grip, head, trim)], instance: stem },
        scene
      );
      beam.color.copyFrom(material.emissiveColor);
      target.position.copyFrom(end);
      target.scaling.setAll(pixelSize(camera, end, height));

      // Hide the ground marker when it would cover the lens.
      const a = Vector3.TransformCoordinates(head, camera.getTransformationMatrix());
      const b = Vector3.TransformCoordinates(end, camera.getTransformationMatrix());
      const pixels =
        (Math.hypot((a.x - b.x) * scene.getEngine().getAspectRatio(camera), a.y - b.y) * height) /
        2;
      beam.setEnabled(pixels > 36);
      target.setEnabled(pixels > 30);
      if (pixels > 36) {
        MeshBuilder.CreateDashedLines(
          'floodlight-guide',
          {
            points: [Vector3.Lerp(head, end, 10 / pixels), end],
            instance: beam,
          },
          scene
        );
        beam.refreshBoundingInfo();
      }
    },
    dispose() {
      stem.dispose();
      beam.dispose();
      handle.dispose();
      target.dispose();
      material.dispose();
    },
  };
}
