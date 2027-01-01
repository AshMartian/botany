import { socialState } from '@/services/shared/SocialClient';
import { mountToolMotion, settlingCollection } from './ToolMotion';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { gearId } from '@/models/inventory/Equipment';
import { watch } from 'vue';
import {
  AbstractMesh,
  AnimationGroup,
  BoundingInfo,
  Color3,
  GlowLayer,
  Material,
  Mesh,
  PBRMaterial,
  Skeleton,
  TransformNode,
  Texture,
  VertexData,
  VertexBuffer,
  Vector3,
} from '@babylonjs/core';
import { useColonyStore } from '@/stores/colonyStore';
import { hullNormal } from './TerrAFinish';
import { landingPose } from './LandingPose';
import { bootContact } from './TerrABoot';
import {
  coatings,
  fabricate,
  fittedFrame,
  socketOffsets,
  type Frame,
  type Surface,
} from './TerrAShell';

import { FoundryFinish, LensTint, pigment } from './FoundryFinish';
import { colorKeys, partKeys } from './BodyParts';
import { channels, weathering } from './Workshop';

const pigmentFields = new Set([...Object.keys(channels), ...partKeys.flatMap(colorKeys)]);
const finishFields = new Set([
  ...pigmentFields,
  ...Object.keys(weathering),
  'metal',
  'polish',
  'brightness',
]);

function equal(a: number[], b: number[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Drive the shell directly from the player's skinned animation and terrain IK.
// Only the rigid sole needs a correction after the human gait is evaluated.
export function mountTerrA(
  root: AbstractMesh,
  skeleton: Skeleton,
  groups: AnimationGroup[],
  remote?: () => Frame
) {
  const scene = root.getScene(),
    engine = scene.getEngine(),
    colony = useColonyStore();
  const joints = new Map(
    skeleton.bones.map((b) => [b.name.slice(b.name.lastIndexOf(':') + 1), b.getIndex()])
  );
  const source = root.getChildMeshes().find((m) => m.skeleton === skeleton);
  if (!source || !joints.has('Hips')) return;
  for (const mesh of root.getChildMeshes()) {
    mesh.isVisible = false;
    globalThis.shadowGenerator?.removeShadowCaster(mesh, false);
  }
  const body = new TransformNode('Terr-A', scene);
  body.parent = source.parent;
  // Babylon derives bounds before skinning. The imported parent scales raw
  // vertices down to centimetres at the feet, while the skin renders in metres.
  // Convert a conservative full-pose box into that parent's local space once.
  const inverseBody = body.computeWorldMatrix(true).clone().invert();
  const center = Vector3.TransformNormal(new Vector3(0, 0.85, 0), inverseBody);
  const radius = Vector3.TransformNormal(new Vector3(0, 1.2, 0), inverseBody).length();
  const extent = new Vector3(radius, radius, radius);
  const minimum = center.subtract(extent);
  const maximum = center.add(extent);
  const glow = scene.getGlowLayerByName('glow') as GlowLayer | null;
  const meshes = new Map<string, Mesh>();
  const heads = new Map<string, Mesh>();
  // Keep helmet triangles separate so only the player's eye camera can hide
  // them. Shadows and every other camera retain the complete character.
  function syncHead(channel: string, mesh: Mesh, batch: Surface) {
    let head = heads.get(channel);
    if (!head) {
      head = new Mesh('Terr-A helmet ' + channel, scene);
      head.parent = body;
      head.skeleton = skeleton;
      head.material = mesh.material;
      head.sideOrientation = mesh.sideOrientation;
      head.isPickable = false;
      head.metadata = { playerCameraHead: !remote };
      glow?.addExcludedMesh(head);
      if (!remote) globalThis.shadowGenerator?.addShadowCaster(head, false);
      heads.set(channel, head);
    }
    const helmet: number[] = [],
      chassis: number[] = [];
    for (let i = 0; i < batch.indices.length; i += 3) {
      const triangle = batch.indices.slice(i, i + 3);
      (triangle.some((v) => batch.parts[v] === 'head') ? helmet : chassis).push(...triangle);
    }
    const data = VertexData.ExtractFromMesh(mesh);
    data.indices = new Uint16Array(helmet);
    data.applyToMesh(head, true);
    head.setBoundingInfo(new BoundingInfo(minimum, maximum, head.computeWorldMatrix(true)));
    head.hasVertexAlpha = false;
    mesh.setIndices(new Uint16Array(chassis));
  }
  // Clone only the local player's four translation tracks before playback.
  // Offsetting their original keys carries the entire limb through every pose.
  const tracks = groups.flatMap((group) => group.targetedAnimations);
  const sockets = skeleton.bones.flatMap((bone) => {
    const name = bone.name.split(':').pop();
    if (
      name !== 'LeftShoulder' &&
      name !== 'RightShoulder' &&
      name !== 'LeftUpLeg' &&
      name !== 'RightUpLeg'
    )
      return [];
    const node = bone.getTransformNode();
    const parent = bone.getParent();
    if (!node || !parent) return [];
    const units = parent.getAbsoluteInverseBindMatrix().m[0];
    const keys = tracks.flatMap((track) => {
      if (track.target !== node || track.animation.targetProperty !== 'position') return [];
      track.animation = track.animation.clone(true);
      return track.animation.getKeys().map((key) => ({ key, x: key.value.x }));
    });
    return [{ name, units, keys } as const];
  });
  let footprint = 1;
  let pending: Texture | null = null;
  const inventory = useInventoryStore();
  const pose = landingPose(root, skeleton);
  const toolMotion = remote ? () => undefined : mountToolMotion(root, skeleton);
  let surfaces: Pick<Surface, 'positions' | 'joints'>[] = [];
  let shell: ReturnType<typeof fabricate> = new Map();
  const finishes = new Map<string, FoundryFinish>();
  const stop = watch(
    () => ({
      ...(remote
        ? remote()
        : fittedFrame(
            colony.preview ?? {
              ...(socialState.appearance ?? colony.data),
              core: colony.data.core,
            },
            colony.equipment
          )),
      gear: {
        hand: remote ? undefined : gearId(inventory.loadout.hand?.id),
        armor: remote ? undefined : gearId(inventory.loadout.armor?.id),
        back: remote ? undefined : gearId(inventory.loadout.back?.id),
        gliding: remote ? false : inventory.gliding,
      },
    }),
    (d, previous) => {
      // XP and unlock changes can invalidate equipment without changing the worn shell.
      if (previous && JSON.stringify(d) === JSON.stringify(previous)) return;
      const layers = coatings(d);
      const changed = (key: string) =>
        !previous || d[key as keyof Frame] !== previous[key as keyof Frame];
      const rebuild =
        !previous ||
        Object.keys(d).some((key) => key !== 'gear' && !finishFields.has(key) && changed(key)) ||
        JSON.stringify(previous.gear) !== JSON.stringify(d.gear);
      const repaint = rebuild || Array.from(pigmentFields).some(changed);
      const old = shell;
      if (rebuild) {
        const offsets = socketOffsets(d);
        for (const { name, units, keys } of sockets) {
          for (const { key, x } of keys) key.value.x = x + offsets[name] * units;
        }
        footprint = d.boots / 100;
        shell = fabricate(d, joints, d.gear);
        surfaces = Array.from(shell.values(), ({ positions, joints }) => ({ positions, joints }));
      }
      for (const [channel, batch] of shell) {
        let mesh = meshes.get(channel);
        if (!mesh) {
          mesh = new Mesh('Terr-A ' + (channel === 'paint' ? 'chassis' : channel), scene);
          mesh.parent = body;
          mesh.skeleton = skeleton;
          // On multisampled WebGL, ANGLE can lose entire skinned layers in a
          // batch even though every draw callback runs. Submit the preceding
          // commands at each layer boundary. This does not wait for the GPU.
          if (!engine.isWebGPU && engine.getCreationOptions().antialias) {
            mesh.onBeforeDrawObservable.add(() => {
              if (engine.currentRenderPassId === scene.activeCamera?.renderPassId)
                engine.flushFramebuffer();
            });
          }
          mesh.isPickable = false;
          mesh.sideOrientation = scene.useRightHandedSystem
            ? Material.CounterClockWiseSideOrientation
            : Material.ClockWiseSideOrientation;
          const coating = new PBRMaterial('Terr-A ' + channel, scene);
          mesh.material = coating;
          if (channel !== 'light' && channel !== 'glass')
            finishes.set(channel, new FoundryFinish(coating));
          else new LensTint(coating, channel === 'glass');
          // Small display features need crisp emission. Blurring them in
          // the world glow pass bleeds the hidden face through the helmet.
          glow?.addExcludedMesh(mesh);
          if (!remote) globalThis.shadowGenerator?.addShadowCaster(mesh, false);
          meshes.set(channel, mesh);
        }
        const mat = mesh.material as PBRMaterial;
        mesh.metadata = { frame: d, parts: batch.parts };
        const coating = finishes.get(channel);
        if (coating) {
          coating.dust = d.dust / 100;
          coating.wear = d.wear / 100;
          coating.signal = channel === 'paint' ? d.brightness / 100 : 0;
          mat.detailMap.bumpLevel =
            channel === 'paint' ? 0.27 + 0.51 * coating.wear : channel === 'trim' ? 0.38 : 0.5;
          mat.detailMap.diffuseBlendLevel = 0.07 + 0.16 * coating.wear;
        }
        const [, metal, rough] = layers[channel];
        mat.metallic = metal;
        mat.roughness = rough;
        if (!repaint && !(channel === 'light' && changed('brightness'))) continue;
        mat.albedoColor = Color3.White();
        mat.emissiveColor = Color3.White().scale(
          channel === 'light' ? (1.05 * d.brightness) / 100 : channel === 'glass' ? 0.08 : 0
        );
        const data = new VertexData();
        mesh.useVertexColors = true;
        data.colors = pigment(batch, channel, d);
        if (!rebuild) {
          if (data.colors) {
            mesh.updateVerticesData(VertexBuffer.ColorKind, data.colors);
            heads.get(channel)?.updateVerticesData(VertexBuffer.ColorKind, data.colors);
          }
          continue;
        }
        if (batch.uvs) {
          data.uvs = new Float32Array(batch.uvs);
          if (channel !== 'paint' && !mat.bumpTexture) {
            mat.bumpTexture = new Texture(hullNormal('Satin'), scene, false, false);
            mat.bumpTexture.gammaSpace = false;
            mat.bumpTexture.name = 'Terr-A machined normal';
            mat.invertNormalMapX = !scene.useRightHandedSystem;
            mat.invertNormalMapY = scene.useRightHandedSystem;
          }
          if (channel === 'paint' && d.finish !== previous?.finish) {
            pending?.dispose();
            const texture = new Texture(hullNormal(d.finish), scene, false, false);
            texture.name = 'Terr-A ' + d.finish + ' normal';
            texture.gammaSpace = false;
            mat.invertNormalMapX = !scene.useRightHandedSystem;
            mat.invertNormalMapY = scene.useRightHandedSystem;
            // Keep drawing the old hull until the replacement tile is ready.
            pending = texture;
            const bind = () => {
              if (pending !== texture) return;
              mat.bumpTexture?.dispose();
              mat.bumpTexture = texture;
              pending = null;
            };
            if (texture.isReady()) bind();
            else texture.onLoadObservable.addOnce(bind);
          }
        }
        const positions = new Float32Array(batch.positions);
        const normals = new Float32Array(batch.normals);
        // A continuous edit usually changes only the surface geometry.
        // Reuse the GPU buffers when the topology and rigid skin match.
        const before = old.get(channel);
        if (before && equal(before.indices, batch.indices) && equal(before.joints, batch.joints)) {
          mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
          mesh.updateVerticesData(VertexBuffer.NormalKind, normals);
          if (data.uvs) mesh.updateVerticesData(VertexBuffer.UVKind, data.uvs);
          if (data.colors) mesh.updateVerticesData(VertexBuffer.ColorKind, data.colors);
          syncHead(channel, mesh, batch);
          continue;
        }
        data.positions = positions;
        data.normals = normals;
        data.indices = new Uint16Array(batch.indices);
        data.matricesIndices = new Float32Array(batch.joints);
        data.matricesWeights = new Float32Array(batch.weights);
        data.applyToMesh(mesh, true);
        mesh.setBoundingInfo(new BoundingInfo(minimum, maximum, mesh.computeWorldMatrix(true)));
        mesh.hasVertexAlpha = false;
        syncHead(channel, mesh, batch);
      }
    },
    { immediate: true }
  );
  root.onDisposeObservable.addOnce(() => {
    stop();
    pending?.dispose();
    pending = null;
    for (const mesh of [...meshes.values(), ...heads.values()]) {
      glow?.removeExcludedMesh(mesh);
      globalThis.shadowGenerator?.removeShadowCaster(mesh, false);
      mesh.dispose(false, !mesh.metadata?.playerCameraHead);
    }
    body.dispose();
  });
  const finish = groups.find((g) => g.name.startsWith('JumpFinish_'));
  const idle = groups.find((g) => g.name.startsWith('Idle_'));
  const walk = groups.find((g) => g.name.startsWith('Walk_'));
  const feet = skeleton.bones
    .filter((b) => b.name.endsWith(':LeftFoot') || b.name.endsWith(':RightFoot'))
    .map(bootContact);
  return (roll = 0, fall = 0) => {
    if (remote) return;
    const item = inventory.loadout.hand?.id;
    const held = !!item;
    const landing = finish?.isPlaying ? Math.max(0, finish.weight) : 0;
    const players = usePlayerStore();
    const jumping = !!players.getPlayer(players.selfPlayerId!)?.move.jumpRunning;
    // A freshly scooped depression can briefly lose the foot ray. Finish the
    // physical action instead of replacing a supported reach with a fall pose.
    if (!item && !roll && !jumping && fall && !landing && settlingCollection(scene))
      return toolMotion(item);
    if (jumping) toolMotion(item, true);

    // Excavation can drop the feet into a landing animation. Keep the
    // recovering grip through the brace, before checking ground clearance.
    const carry =
      !roll && (fall || landing) && (item === 'pickaxe' || item === 'shovel' || item === 'auger')
        ? () => toolMotion(item, false, true)
        : undefined;
    if (roll || (!carry && (fall || landing))) toolMotion(item, true);
    if (roll || fall || held || landing)
      pose(
        roll,
        fall,
        surfaces,
        held,
        item === 'nutrient_can' ? inventory.stroke : 0,
        landing,
        carry
      );
    if (roll || fall || landing) return;
    const walkWeight = walk?.isPlaying ? walk.weight : 0;
    if (!walkWeight && !idle?.isPlaying) return toolMotion(item);
    let gap = Infinity;
    for (const fit of feet) gap = Math.min(gap, fit?.(footprint, walkWeight) ?? Infinity);
    // Correct only residual boot clearance. Character resets the root from
    // the collision body before the next evaluation, so this never accumulates.
    if (Number.isFinite(gap)) root.position.y -= Math.max(-0.075, Math.min(0.03 * walkWeight, gap));
    toolMotion(item);
  };
}
