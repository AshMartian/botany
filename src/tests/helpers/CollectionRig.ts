import { readFileSync } from 'node:fs';
import {
  LoadAssetContainerAsync,
  NullEngine,
  Scene,
  Mesh,
  MeshBuilder,
  PickingInfo,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { exportRobot } from '../../models/common/character/TerrAExport';
import { factoryBody } from '../../models/common/character/Workshop';
import {
  mountToolMotion,
  collectResource,
  actionMotionSnapshot,
} from '../../models/common/character/ToolMotion';
import type { Frame } from '../../models/common/character/TerrAShell';

/** The actual shipped Humanoit-reduced rig, not a synthetic two-bone stand-in. */
export async function collectionRig(
  overrides: Partial<Frame> = {},
  grade = 0,
  yaw = 0,
  distance = 0.65,
  height = 0.12
) {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const root = new Mesh('collection-audit-root', scene);
  const asset = await LoadAssetContainerAsync(
    exportRobot(readFileSync('public/resources/graphics/characters/Terr-A.rig'), {
      ...factoryBody(),
      ...overrides,
    }),
    scene,
    { pluginExtension: '.glb', pluginOptions: { gltf: { skipMaterials: true } } }
  );
  asset.addAllToScene();
  asset.meshes[0].parent = root;
  const skeleton = asset.skeletons[0];
  for (const b of skeleton.bones) b.name = b.name.replace(/^mixamorig:?/, 'mixamorig:');
  const idle = asset.animationGroups.find((g) => g.name === 'Idle')!;
  const bone = (suffix: string) => skeleton.bones.find((b) => b.name.endsWith(':' + suffix))!;
  const point = (suffix: string) =>
    bone(suffix).getTransformNode()!.computeWorldMatrix(true).getTranslation();
  const palm = (side: 'Left' | 'Right') =>
    Vector3.TransformCoordinates(
      new Vector3(side === 'Right' ? -0.712 : 0.712, 1.335, -0.014),
      bone(side + 'Hand')
        .getAbsoluteInverseBindMatrix()
        .multiply(
          bone(side + 'Hand')
            .getTransformNode()!
            .computeWorldMatrix(true)
        )
    );
  const floor = MeshBuilder.CreateGround('audit-slope', { width: 12, height: 12 }, scene);
  floor.rotation.x = Math.atan(grade);
  floor.metadata = { isTerrainChunk: true };
  floor.computeWorldMatrix(true);
  const target = MeshBuilder.CreateBox('audit-loose-resource', { size: 0.12 }, scene);
  target.position.set(
    Math.sin(yaw) * distance,
    height - grade * Math.cos(yaw) * distance,
    Math.cos(yaw) * distance
  );
  const hit = new PickingInfo();
  hit.hit = true;
  hit.pickedMesh = target;
  hit.pickedPoint = target.position.clone();
  const motion = mountToolMotion(root, skeleton);
  const bones = skeleton.bones
    .filter((b) => b.getIndex() >= 0)
    .sort((a, b) => a.getIndex() - b.getIndex());
  const skinVertices = asset.meshes.flatMap((mesh) => {
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const joints = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind);
    if (!positions || !joints) return [];
    const vertices: { bind: Vector3; joint: number }[] = [];
    for (let i = 0; i < positions.length / 3; i++)
      if (bones[joints[i * 4]])
        vertices.push({ bind: Vector3.FromArray(positions, i * 3), joint: joints[i * 4] });
    return vertices;
  });
  const handVertices = skinVertices.filter(({ joint }) => bones[joint].name.includes('Hand'));
  const torsoVertices = skinVertices.filter(({ joint }) =>
    /:(Hips|Spine\d*)$/.test(bones[joint].name)
  );
  const clearanceDetails = (vertices: typeof skinVertices) => {
    const normal = Vector3.TransformNormal(
      Vector3.Up(),
      floor.computeWorldMatrix(true)
    ).normalize();
    const skins = bones.map((b) =>
      b.getAbsoluteInverseBindMatrix().multiply(b.getTransformNode()!.computeWorldMatrix(true))
    );
    let closest = { distance: Infinity, bone: '', point: [] as number[] };
    for (const { bind, joint } of vertices) {
      const p = Vector3.TransformCoordinates(bind, skins[joint]);
      const distance = Vector3.Dot(p.subtract(floor.getAbsolutePosition()), normal);
      if (distance < closest.distance)
        closest = { distance, bone: bones[joint].name, point: p.asArray() };
    }
    return closest;
  };
  const handClearanceDetails = () => clearanceDetails(handVertices);
  const torsoClearanceDetails = () => clearanceDetails(torsoVertices);
  const handClearance = () => handClearanceDetails().distance;
  function reset(frame = idle.from) {
    root.position.set(0, -0.06, 0);
    for (const { animation, target } of idle.targetedAnimations)
      target[animation.targetProperty] = animation.evaluate(frame).clone();
  }
  reset();
  return {
    scene,
    skeleton,
    groups: asset.animationGroups,
    root,
    target,
    hit,
    motion,
    point,
    palm,
    handClearance,
    handClearanceDetails,
    torsoClearanceDetails,
    reset,
    request: (scoop = false) => collectResource(hit, scoop),
    snapshot: () => actionMotionSnapshot(scene),
    dispose() {
      root.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}
