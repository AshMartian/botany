import { mountToolMotion } from './ToolMotion';
import { detailSurface, projectDetailUVs } from '@/models/scene/SurfaceMaterials';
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

// Bake color in bind space so dust and exposed metal follow the rigid plates.
// Matching positions at the UV seam receive the same variation on both sides.
const dustColor = Color3.FromHexString('#bb7045').toLinearSpace();
const alloy = Color3.FromHexString('#a9b6c1').toLinearSpace();
function weatheredColors(batch: Surface, base: Color3, d: Frame) {
  const colors = new Float32Array((batch.positions.length / 3) * 4);
  const tint = new Color3();
  for (let i = 0, j = 0; i < batch.positions.length; i += 3, j++) {
    const x = batch.positions[i],
      y = batch.positions[i + 1],
      z = batch.positions[i + 2];
    const seed = Math.sin(x * 137 + y * 297 + z * 179) * 113.7;
    const grain = seed - Math.floor(seed);
    const wear = (((batch.rim?.[j] ?? 0) * d.wear) / 100) * (0.14 + 0.86 * grain ** 2);
    const dust = (d.dust / 100) * (0.18 + 0.8 * Math.max(0, 1 - y / 1.12)) * (0.68 + 0.32 * grain);
    Color3.LerpToRef(base, alloy, wear, tint);
    Color3.LerpToRef(tint, dustColor, dust, tint);
    colors[j * 4] = tint.r;
    colors[j * 4 + 1] = tint.g;
    colors[j * 4 + 2] = tint.b;
    colors[j * 4 + 3] = 1;
  }
  return colors;
}

// Drive the shell directly from the player's skinned animation and terrain IK.
// Only the rigid sole needs a correction after the human gait is evaluated.
export function mountTerrA(root: AbstractMesh, skeleton: Skeleton, groups: AnimationGroup[]) {
  const scene = root.getScene(),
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
  const toolMotion = mountToolMotion(root, skeleton);
  let surfaces: Pick<Surface, 'positions' | 'joints'>[] = [];
  const stop = watch(
    () => ({
      ...fittedFrame(colony.data, colony.equipment),
      gear: {
        hand: gearId(inventory.loadout.hand?.id),
        armor: gearId(inventory.loadout.armor?.id),
        back: gearId(inventory.loadout.back?.id),
        gliding: inventory.gliding,
      },
    }),
    (d, previous) => {
      // XP and unlock changes can invalidate equipment without changing the worn shell.
      if (previous && JSON.stringify(d) === JSON.stringify(previous)) return;
      const offsets = socketOffsets(d);
      for (const { name, units, keys } of sockets) {
        for (const { key, x } of keys) key.value.x = x + offsets[name] * units;
      }
      footprint = d.boots / 100;
      const layers = coatings(d);
      const shell = fabricate(d, joints, d.gear);
      surfaces = Array.from(shell.values(), ({ positions, joints }) => ({ positions, joints }));
      for (const [channel, batch] of shell) {
        let mesh = meshes.get(channel);
        if (!mesh) {
          mesh = new Mesh('Terr-A ' + (channel === 'paint' ? 'chassis' : channel), scene);
          mesh.parent = body;
          mesh.skeleton = skeleton;
          mesh.isPickable = false;
          mesh.sideOrientation = scene.useRightHandedSystem
            ? Material.CounterClockWiseSideOrientation
            : Material.ClockWiseSideOrientation;
          const coating = new PBRMaterial('Terr-A ' + channel, scene);
          mesh.material = coating;
          if (channel !== 'light') {
            detailSurface(coating, channel === 'glass' ? 'glass' : 'alloy');
            glow?.addExcludedMesh(mesh);
          }
          globalThis.shadowGenerator?.addShadowCaster(mesh, false);
          meshes.set(channel, mesh);
        }
        const mat = mesh.material as PBRMaterial;
        const [hex, metal, rough] = layers[channel];
        mat.albedoColor = Color3.FromHexString(hex).toLinearSpace();
        mat.metallic = metal;
        mat.roughness = rough;
        mat.emissiveColor = mat.albedoColor.scale(channel === 'light' ? 1 : 0.16);
        const data = new VertexData();
        const exposed = channel !== 'light' && channel !== 'glass';
        mesh.useVertexColors = exposed && (d.dust > 0 || !!batch.rim);
        if (mesh.useVertexColors) {
          data.colors = weatheredColors(batch, mat.albedoColor, d);
          mat.albedoColor = Color3.White();
          mat.roughness = rough + ((0.92 - rough) * d.dust) / 100;
          mat.metallic = metal * (1 - d.dust / 100);
        }
        if (batch.uvs) {
          data.uvs = batch.uvs;
          if (d.finish !== previous?.finish) {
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
        if (exposed && !batch.uvs) data.uvs = projectDetailUVs(batch.positions);
        data.positions = batch.positions;
        data.indices = batch.indices;
        data.normals = batch.normals;
        data.matricesIndices = batch.joints;
        data.matricesWeights = batch.weights;
        data.applyToMesh(mesh);
        mesh.setBoundingInfo(new BoundingInfo(minimum, maximum, mesh.computeWorldMatrix(true)));
        mesh.metadata = { frame: d };
      }
    },
    { immediate: true }
  );
  root.onDisposeObservable.addOnce(() => {
    stop();
    pending?.dispose();
    pending = null;
    for (const mesh of meshes.values()) {
      glow?.removeExcludedMesh(mesh);
      globalThis.shadowGenerator?.removeShadowCaster(mesh, false);
      mesh.dispose(false, true);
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
    const item = inventory.loadout.hand?.id;
    const held = !!item;
    const landing = finish?.isPlaying ? Math.max(0, finish.weight) : 0;
    // Excavation can drop the feet into a landing animation. Keep the
    // recovering grip through the brace, before checking ground clearance.
    const carry =
      !roll && (fall || landing) && (item === 'pickaxe' || item === 'shovel')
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
