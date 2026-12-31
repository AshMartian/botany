import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import performanceService from '@/services/PerformanceService';
import {
  AbstractMesh,
  Bone,
  Color3,
  LinesMesh,
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  Ray,
  Scene,
  Skeleton,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';

export interface FootIKAdjustmentInput {
  leftFootY: number;
  rightFootY: number;
  leftGroundY: number | null;
  rightGroundY: number | null;
  footHeightOffset?: number;
  maxStepDown?: number;
  maxStepUp?: number;
  flatDeadband?: number;
  /** World height of a planted ankle in the uncorrected animation. */
  stanceFootY?: number;
}

export interface FootIKAdjustmentResult {
  pelvisOffsetY: number;
  leftTargetY: number;
  rightTargetY: number;
  hasGroundContact: boolean;
  isFlatGround: boolean;
  leftSupport: number;
  rightSupport: number;
}

export interface TwoBoneLegAngles {
  hipPitchDelta: number;
  kneePitchDelta: number;
}

export interface FootSlopeAngles {
  pitch: number;
  roll: number;
}

export const MAX_ANKLE_SLOPE_RAD = (18 * Math.PI) / 180; // ~0.314 rad (±18°)
export const FLAT_GROUND_DEADBAND = 0.04;
const MAX_PELVIS_DROP = 0.35;
const MAX_PELVIS_LIFT = 0.05;

/**
 * Transforms a world-space rotation hinge axis into a bone TransformNode's local space.
 * Handles negative-determinant world matrices (such as glTF __root__ scaling.z = -1)
 * by flipping the axial vector so post-multiplying Quaternion.RotationAxis(localAxis, angle)
 * always rotates in the exact intended world-space direction.
 */
export function worldAxisToLocalAxis(worldAxis: Vector3, nodeWorldMatrix: Matrix): Vector3 {
  const invWorld = nodeWorldMatrix.clone().invert();
  const localAxis = Vector3.TransformNormal(worldAxis, invWorld);
  if (localAxis.lengthSquared() < 1e-10) {
    return Vector3.Right();
  }
  localAxis.normalize();
  if (nodeWorldMatrix.determinant() < 0) {
    localAxis.scaleInPlace(-1);
  }
  return localAxis;
}

/**
 * Geometrically determines the rotation sign (+1 or -1) around `hingeAxis` that moves
 * `boneDir` toward `desiredMoveDir` in Babylon's left-handed coordinate system
 * (where +angle around `hingeAxis` moves `boneDir` along `hingeAxis × boneDir`).
 */
export function computeHingeBendSign(
  hingeAxis: Vector3,
  boneDir: Vector3,
  desiredMoveDir: Vector3,
  fallbackSign: 1 | -1
): 1 | -1 {
  const tangent = Vector3.Cross(hingeAxis, boneDir);
  const dot = Vector3.Dot(tangent, desiredMoveDir);
  if (Math.abs(dot) < 0.05) {
    return fallbackSign;
  }
  return dot > 0 ? 1 : -1;
}

/**
 * Computes clamped sagittal-plane ankle pitch (radians) to align a boot sole
 * with a terrain surface normal relative to the character's forward axis.
 * Roll is always 0 to prevent unnatural ankle twisting on Mixamo glTF rigs.
 */
export function computeFootSlopeAngles(
  normal: { x: number; y: number; z: number } | null,
  forward: { x: number; y: number; z: number },
  _right?: { x: number; y: number; z: number },
  maxAngleRad = MAX_ANKLE_SLOPE_RAD
): FootSlopeAngles {
  if (!normal || normal.y <= 0.05) {
    return { pitch: 0, roll: 0 };
  }

  const nDotFwd = normal.x * forward.x + normal.y * forward.y + normal.z * forward.z;
  const rawPitch = Math.atan2(-nDotFwd, normal.y);

  const clamp = (v: number) => Math.max(-maxAngleRad, Math.min(maxAngleRad, v));
  return {
    pitch: clamp(rawPitch),
    roll: 0,
  };
}

/**
 * Pure calculation for two-foot terrain IK targets and pelvis height offset.
 * On flat/nearly-flat ground (|leftGroundY - rightGroundY| < flatDeadband), returns zero
 * offsets so the base animation remains untouched. On slopes, lowers the pelvis by the
 * downhill difference (clamped to [-0.35, 0.05]) so neither leg over-stretches.
 */
export function computeFootIKAdjustments(input: FootIKAdjustmentInput): FootIKAdjustmentResult {
  const footHeightOffset = input.footHeightOffset ?? 0.13;
  const maxStepDown = input.maxStepDown ?? MAX_PELVIS_DROP;
  const maxStepUp = input.maxStepUp ?? 0.45;
  const flatDeadband = input.flatDeadband ?? FLAT_GROUND_DEADBAND;

  // The ankle rises during toe-off. Fade support over the first 7 cm
  // of lift so that the swinging leg cannot pull the pelvis down.
  const support = (y: number, ground: number | null) => {
    if (ground === null) return 0;
    if (input.stanceFootY === undefined) return 1;
    const t = Math.max(0, Math.min(1, (y - input.stanceFootY) / 0.07));
    return 1 - t * t * (3 - 2 * t);
  };
  const leftSupport = support(input.leftFootY, input.leftGroundY);
  const rightSupport = support(input.rightFootY, input.rightGroundY);
  const hasGroundContact = leftSupport > 0 || rightSupport > 0;
  const isFlatGround =
    input.leftGroundY !== null &&
    input.rightGroundY !== null &&
    Math.abs(input.leftGroundY - input.rightGroundY) < flatDeadband;
  if (!hasGroundContact || isFlatGround) {
    return {
      pelvisOffsetY: 0,
      leftTargetY: input.leftFootY,
      rightTargetY: input.rightFootY,
      hasGroundContact,
      isFlatGround,
      leftSupport,
      rightSupport,
    };
  }

  const delta = (foot: number, ground: number | null, weight: number) => {
    if (ground === null || !weight) return null;
    const base = Math.min(foot, input.stanceFootY ?? foot);
    return weight * (ground + footHeightOffset - base);
  };
  const leftDelta = delta(input.leftFootY, input.leftGroundY, leftSupport);
  const rightDelta = delta(input.rightFootY, input.rightGroundY, rightSupport);

  const minDelta =
    leftDelta !== null && rightDelta !== null
      ? Math.min(leftDelta, rightDelta)
      : (leftDelta ?? rightDelta ?? 0);

  const pelvisMin = -Math.min(maxStepDown, MAX_PELVIS_DROP);
  const pelvisOffsetY = Math.max(pelvisMin, Math.min(MAX_PELVIS_LIFT, minDelta));

  // Only the difference between supports requires knee flexion. When the
  // collider lags a steep rise, asking both knees to absorb it causes a squat.
  const target = (foot: number, offset: number | null) =>
    foot + pelvisOffsetY + (offset === null ? 0 : Math.min(maxStepUp, offset - minDelta));
  return {
    pelvisOffsetY,
    leftTargetY: target(input.leftFootY, leftDelta),
    rightTargetY: target(input.rightFootY, rightDelta),
    hasGroundContact,
    isFlatGround,
    leftSupport,
    rightSupport,
  };
}

/**
 * Analytical 2-bone leg IK solver using the Law of Cosines.
 * Given thigh length (L1), shin length (L2), current hip-to-foot distance, and desired
 * hip-to-foot distance, returns incremental hip flexion and knee bend angles (radians).
 * Returns {0, 0} when the foot is already at the target distance (preserving base animation).
 */
export function solveTwoBoneLegAngles(
  thighLength: number,
  shinLength: number,
  currentDist: number,
  targetDist: number
): TwoBoneLegAngles {
  if (thighLength <= 0.001 || shinLength <= 0.001) {
    return { hipPitchDelta: 0, kneePitchDelta: 0 };
  }

  const minReach = Math.abs(thighLength - shinLength) + 0.02;
  const maxReach = thighLength + shinLength - 0.005;

  const d0 = Math.max(minReach, Math.min(maxReach, currentDist));
  const d1 = Math.max(minReach, Math.min(maxReach, targetDist));

  if (Math.abs(d1 - d0) < 0.005) {
    return { hipPitchDelta: 0, kneePitchDelta: 0 };
  }

  const clampCos = (v: number) => Math.max(-1, Math.min(1, v));

  // Law of cosines for hip angle (between thigh and hip->foot line)
  const hipAngle = (d: number) =>
    Math.acos(
      clampCos(
        (thighLength * thighLength + d * d - shinLength * shinLength) / (2 * thighLength * d)
      )
    );

  // Law of cosines for interior knee angle (pi = straight leg, smaller = more bent)
  const kneeInterior = (d: number) =>
    Math.acos(
      clampCos(
        (thighLength * thighLength + shinLength * shinLength - d * d) /
          (2 * thighLength * shinLength)
      )
    );

  const hipPitchDelta = hipAngle(d1) - hipAngle(d0);
  // Positive kneePitchDelta = bend knee further
  const kneePitchDelta = kneeInterior(d0) - kneeInterior(d1);

  return {
    hipPitchDelta: Math.max(-0.8, Math.min(0.8, hipPitchDelta)),
    kneePitchDelta: Math.max(-0.2, Math.min(1.4, kneePitchDelta)),
  };
}

interface LegChain {
  hipBone: Bone;
  kneeBone: Bone;
  footBone: Bone;
  toeBone: Bone | null;
  hipNode: TransformNode | null;
  kneeNode: TransformNode | null;
  footNode: TransformNode | null;
  hipFlexSign: 1 | -1 | null;
  kneeBendSign: 1 | -1 | null;
  smoothHipPitch: number;
  smoothKneePitch: number;
  smoothFootPitch: number;
}

interface TerrainHitSample {
  y: number | null;
  normal: Vector3 | null;
}

/**
 * Analytical 2-bone foot-placement Inverse Kinematics controller for Mixamo glTF skeletons.
 * Runs after animation evaluation each frame to plant feet naturally on Mars slopes and craters
 * without breaking glTF coordinate space or 0.01 bone scaling.
 */
export default class PlayerIKController {
  private scene: Scene;
  private skinnedMesh: AbstractMesh;
  private skeleton: Skeleton;
  private rootNode: TransformNode;
  private isFlyingProvider: () => boolean;

  private leftLeg: LegChain | null = null;
  private rightLeg: LegChain | null = null;

  private pelvisOffsetY = 0;
  private ikWeight = 0;
  private enabled = true;
  private lastGroundContact = false;
  private debugVisualsEnabled = false;
  private debugLeftSphere: Mesh | null = null;
  private debugRightSphere: Mesh | null = null;
  private debugLeftLine: LinesMesh | null = null;
  private debugRightLine: LinesMesh | null = null;
  private debugForwardLine: LinesMesh | null = null;
  private debugMat: StandardMaterial | null = null;

  // Reusable scratch objects to avoid per-frame allocations
  private readonly ray = new Ray(Vector3.Zero(), Vector3.Down(), 3.2);
  private readonly tempTargetFootPos = new Vector3();
  private readonly tempLeftFootPos = new Vector3();
  private readonly tempRightFootPos = new Vector3();
  private readonly tempHipPos = new Vector3();
  private readonly tempKneePos = new Vector3();
  private readonly tempForward = new Vector3();
  private readonly tempNegForward = new Vector3();
  private readonly tempRight = new Vector3();
  private readonly tempThighDir = new Vector3();
  private readonly tempShinDir = new Vector3();

  // Ground raycast cache & throttling to avoid 2 expensive terrain triangle raycasts every frame
  private frameCounter = 0;
  private cachedLeftHit: TerrainHitSample = { y: null, normal: null };
  private cachedRightHit: TerrainHitSample = { y: null, normal: null };
  private lastLeftRayX = Number.NaN;
  private lastLeftRayZ = Number.NaN;
  private lastRightRayX = Number.NaN;
  private lastRightRayZ = Number.NaN;

  constructor(params: {
    scene: Scene;
    skinnedMesh: AbstractMesh;
    skeleton: Skeleton;
    rootNode: TransformNode;
    playerId: string;
    isFlyingProvider: () => boolean;
  }) {
    this.scene = params.scene;
    this.skinnedMesh = params.skinnedMesh;
    this.skeleton = params.skeleton;
    this.rootNode = params.rootNode;
    this.isFlyingProvider = params.isFlyingProvider;

    this.initChains();
  }

  private findBone(candidates: string[]): Bone | null {
    for (const name of candidates) {
      const idx = this.skeleton.getBoneIndexByName(name);
      if (idx !== -1) return this.skeleton.bones[idx];
    }
    return null;
  }

  private initChains(): void {
    const lHip = this.findBone(['mixamorig:LeftUpLeg', 'LeftUpLeg']);
    const lKnee = this.findBone(['mixamorig:LeftLeg', 'LeftLeg']);
    const lFoot = this.findBone(['mixamorig:LeftFoot', 'LeftFoot']);
    const lToe = this.findBone(['mixamorig:LeftToeBase', 'LeftToeBase']);

    const rHip = this.findBone(['mixamorig:RightUpLeg', 'RightUpLeg']);
    const rKnee = this.findBone(['mixamorig:RightLeg', 'RightLeg']);
    const rFoot = this.findBone(['mixamorig:RightFoot', 'RightFoot']);
    const rToe = this.findBone(['mixamorig:RightToeBase', 'RightToeBase']);

    if (!lHip || !lKnee || !lFoot || !rHip || !rKnee || !rFoot) {
      console.warn('PlayerIKController: Required Mixamo leg bones not found on skeleton.');
      this.enabled = false;
      return;
    }

    this.leftLeg = {
      hipBone: lHip,
      kneeBone: lKnee,
      footBone: lFoot,
      toeBone: lToe,
      hipNode: lHip.getTransformNode(),
      kneeNode: lKnee.getTransformNode(),
      footNode: lFoot.getTransformNode(),
      hipFlexSign: null,
      kneeBendSign: null,
      smoothHipPitch: 0,
      smoothKneePitch: 0,
      smoothFootPitch: 0,
    };

    this.rightLeg = {
      hipBone: rHip,
      kneeBone: rKnee,
      footBone: rFoot,
      toeBone: rToe,
      hipNode: rHip.getTransformNode(),
      kneeNode: rKnee.getTransformNode(),
      footNode: rFoot.getTransformNode(),
      hipFlexSign: null,
      kneeBendSign: null,
      smoothHipPitch: 0,
      smoothKneePitch: 0,
      smoothFootPitch: 0,
    };
  }

  /**
   * Empirically calibrates the exact rotation sign (+1 or -1) around `localAxis` on the live rig
   * by testing a tiny +0.05 rad probe and measuring which way the child joint actually moves in world space.
   * Immune to glTF scaling.z = -1, Mixamo bone orientations, and coordinate handedness.
   */
  private calibrateNodeSign(
    parentNode: TransformNode,
    childBone: Bone,
    localAxis: Vector3,
    desiredWorldDir: Vector3
  ): 1 | -1 {
    const origQuat = parentNode.rotationQuaternion?.clone();
    if (!origQuat) return 1;

    const beforePos = this.getBoneWorldPos(childBone, new Vector3());
    const probe = Quaternion.RotationAxis(localAxis, 0.05);
    parentNode.rotationQuaternion = origQuat.multiply(probe);
    parentNode.computeWorldMatrix(true);
    const childNode = childBone.getTransformNode();
    if (childNode) childNode.computeWorldMatrix(true);
    const afterPos = this.getBoneWorldPos(childBone, new Vector3());

    // Restore original animated quaternion immediately
    parentNode.rotationQuaternion = origQuat;
    parentNode.computeWorldMatrix(true);
    if (childNode) childNode.computeWorldMatrix(true);

    const delta = afterPos.subtract(beforePos);
    return Vector3.Dot(delta, desiredWorldDir) >= 0 ? 1 : -1;
  }

  private getBoneWorldPos(bone: Bone, target: Vector3): Vector3 {
    const tNode = bone.getTransformNode();
    if (tNode) {
      tNode.computeWorldMatrix(true);
      target.copyFrom(tNode.getAbsolutePosition());
      return target;
    }
    target.copyFrom(bone.getAbsolutePosition(this.skinnedMesh));
    return target;
  }

  private raycastTerrainHit(x: number, refY: number, z: number, out: TerrainHitSample): void {
    this.ray.origin.set(x, refY + 1.4, z);
    const start = performanceService.begin();
    const hit = (() => {
      try {
        return pickWorldRay(
          this.scene,
          this.ray,
          (m) =>
            m.isEnabled() &&
            !m.metadata?.presentationOnly &&
            ((m.metadata?.pioneerStair === true && m.checkCollisions) ||
              (m.isVisible &&
                (m.metadata?.isTerrainChunk === true || m.metadata?.volumetricTerrain === true)))
        );
      } finally {
        performanceService.end('ik.ground', start);
      }
    })();
    if (hit?.hit && hit.pickedPoint) {
      out.y = hit.pickedPoint.y;
      const normal = hit.getNormal(true);
      if (normal) {
        if (out.normal) {
          out.normal.copyFrom(normal);
        } else {
          out.normal = normal.clone();
        }
      } else {
        out.normal = null;
      }
      return;
    }
    out.y = null;
    out.normal = null;
  }

  private decayLegOffsets(chain: LegChain): void {
    chain.smoothHipPitch += (0 - chain.smoothHipPitch) * 0.3;
    chain.smoothKneePitch += (0 - chain.smoothKneePitch) * 0.3;
    chain.smoothFootPitch += (0 - chain.smoothFootPitch) * 0.25;
  }

  private applyLegIK(
    chain: LegChain,
    footPos: Vector3,
    targetFootY: number,
    groundNormal: Vector3 | null,
    charForward: Vector3,
    charRight: Vector3,
    support: number
  ): void {
    const hipPos = this.getBoneWorldPos(chain.hipBone, this.tempHipPos);
    const kneePos = this.getBoneWorldPos(chain.kneeBone, this.tempKneePos);

    let weightedHip = 0;
    let weightedKnee = 0;
    let targetFootPitch = 0;

    if (support > 0) {
      const thighLen = Vector3.Distance(hipPos, kneePos);
      const shinLen = Vector3.Distance(kneePos, footPos);
      const currentDist = Vector3.Distance(hipPos, footPos);

      this.tempTargetFootPos.set(footPos.x, targetFootY, footPos.z);
      const targetDist = Vector3.Distance(hipPos, this.tempTargetFootPos);

      const { hipPitchDelta, kneePitchDelta } = solveTwoBoneLegAngles(
        thighLen,
        shinLen,
        currentDist,
        targetDist
      );

      // Anatomically safe bounds: hip only flexes forward [0..0.45 rad], knee only bends backward [0..0.75 rad]
      weightedHip = Math.max(0, Math.min(0.45, hipPitchDelta)) * this.ikWeight;
      weightedKnee = Math.max(0, Math.min(0.75, kneePitchDelta)) * this.ikWeight;

      // Gentle sagittal-plane ankle slope alignment (clamped to ±12°, zero roll twist)
      const { pitch } = computeFootSlopeAngles(groundNormal, charForward, charRight);
      targetFootPitch = Math.max(-0.21, Math.min(0.21, pitch)) * this.ikWeight;
    }

    chain.smoothHipPitch += (weightedHip * support - chain.smoothHipPitch) * 0.3;
    chain.smoothKneePitch += (weightedKnee * support - chain.smoothKneePitch) * 0.3;
    chain.smoothFootPitch += (targetFootPitch * support - chain.smoothFootPitch) * 0.25;

    // Early out when offsets are negligible so base Mixamo animation is 100% untouched
    if (
      Math.abs(chain.smoothHipPitch) <= 0.002 &&
      Math.abs(chain.smoothKneePitch) <= 0.002 &&
      Math.abs(chain.smoothFootPitch) <= 0.002
    ) {
      return;
    }

    charForward.scaleToRef(-1, this.tempNegForward);
    let anklePitch = chain.smoothFootPitch;

    if (
      (chain.smoothHipPitch > 0.002 || chain.smoothKneePitch > 0.002) &&
      chain.hipNode?.rotationQuaternion &&
      chain.kneeNode?.rotationQuaternion
    ) {
      const origHipQuat = chain.hipNode.rotationQuaternion.clone();
      const origKneeQuat = chain.kneeNode.rotationQuaternion.clone();

      chain.hipNode.computeWorldMatrix(true);
      const localHipAxis = worldAxisToLocalAxis(charRight, chain.hipNode.getWorldMatrix());
      const hipSign = this.calibrateNodeSign(
        chain.hipNode,
        chain.kneeBone,
        localHipAxis,
        charForward
      );

      // Apply hip flexion forward
      if (chain.smoothHipPitch > 0.002) {
        const hipRot = Quaternion.RotationAxis(localHipAxis, hipSign * chain.smoothHipPitch);
        chain.hipNode.rotationQuaternion = origHipQuat.multiply(hipRot);
        chain.hipNode.computeWorldMatrix(true);
      }

      // Apply knee flexion backward
      chain.kneeNode.computeWorldMatrix(true);
      const localKneeAxis = worldAxisToLocalAxis(charRight, chain.kneeNode.getWorldMatrix());
      const kneeSign = this.calibrateNodeSign(
        chain.kneeNode,
        chain.footBone,
        localKneeAxis,
        this.tempNegForward
      );
      if (chain.smoothKneePitch > 0.002) {
        const kneeRot = Quaternion.RotationAxis(localKneeAxis, kneeSign * chain.smoothKneePitch);
        chain.kneeNode.rotationQuaternion = origKneeQuat.multiply(kneeRot);
        chain.kneeNode.computeWorldMatrix(true);
      }
      const footNode = chain.footBone.getTransformNode();
      if (footNode) footNode.computeWorldMatrix(true);

      // Post-verify anatomical knee constraint in world space:
      // knee must remain in front of the hip-foot line (>= 0) and within [75°, 180°].
      const postHip = this.getBoneWorldPos(chain.hipBone, new Vector3());
      const postKnee = this.getBoneWorldPos(chain.kneeBone, new Vector3());
      const postFoot = this.getBoneWorldPos(chain.footBone, new Vector3());
      const postMid = Vector3.Center(postHip, postFoot);
      const postKneeForward = Vector3.Dot(postKnee.subtract(postMid), charForward);
      const postThigh = postHip.subtract(postKnee).normalize();
      const postShin = postFoot.subtract(postKnee).normalize();
      const postAngleDeg =
        (Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(postThigh, postShin)))) * 180) / Math.PI;

      if (postKneeForward < 0.0 || postAngleDeg < 75) {
        // Reject any anatomically invalid joint pose and preserve the clean animated pose
        chain.hipNode.rotationQuaternion = origHipQuat;
        chain.kneeNode.rotationQuaternion = origKneeQuat;
        chain.hipNode.computeWorldMatrix(true);
        chain.kneeNode.computeWorldMatrix(true);
        if (footNode) footNode.computeWorldMatrix(true);
      } else {
        chain.hipFlexSign = hipSign;
        chain.kneeBendSign = kneeSign;
        // Counter the pitch inherited from the thigh and shin so the sole
        // follows the terrain instead of pointing down with the bent knee.
        anklePitch += chain.smoothKneePitch - chain.smoothHipPitch;
      }
    }

    if (Math.abs(anklePitch) > 0.002 && chain.footNode?.rotationQuaternion && chain.toeBone) {
      chain.footNode.computeWorldMatrix(true);
      const localFootAxis = worldAxisToLocalAxis(charRight, chain.footNode.getWorldMatrix());
      // Empirically pick the sign that lifts toes UP for positive uphill pitch (or down for downhill)
      const desiredToeDir = anklePitch > 0 ? Vector3.Up() : Vector3.Down();
      const footSign = this.calibrateNodeSign(
        chain.footNode,
        chain.toeBone,
        localFootAxis,
        desiredToeDir
      );
      const ankleRot = Quaternion.RotationAxis(localFootAxis, footSign * Math.abs(anklePitch));
      chain.footNode.rotationQuaternion = chain.footNode.rotationQuaternion.multiply(ankleRot);
    }
  }

  public update(): void {
    if (!this.enabled || !this.leftLeg || !this.rightLeg) {
      return;
    }

    const isFlying = this.isFlyingProvider();
    const targetWeight = isFlying ? 0 : 1;
    this.ikWeight += (targetWeight - this.ikWeight) * 0.2;

    if (this.ikWeight < 0.02) {
      this.pelvisOffsetY += (0 - this.pelvisOffsetY) * 0.2;
      this.decayLegOffsets(this.leftLeg);
      this.decayLegOffsets(this.rightLeg);
      this.lastGroundContact = false;
      return;
    }

    const leftFootPos = this.getBoneWorldPos(this.leftLeg.footBone, this.tempLeftFootPos);
    const rightFootPos = this.getBoneWorldPos(this.rightLeg.footBone, this.tempRightFootPos);

    // Sample terrain height & normal at most every 2nd frame per foot (staggered), or skip if foot XZ barely moved
    this.frameCounter++;
    const leftMoved =
      this.frameCounter % 12 === 0 ||
      Number.isNaN(this.lastLeftRayX) ||
      Math.abs(leftFootPos.x - this.lastLeftRayX) > 0.03 ||
      Math.abs(leftFootPos.z - this.lastLeftRayZ) > 0.03;
    const rightMoved =
      this.frameCounter % 12 === 1 ||
      Number.isNaN(this.lastRightRayX) ||
      Math.abs(rightFootPos.x - this.lastRightRayX) > 0.03 ||
      Math.abs(rightFootPos.z - this.lastRightRayZ) > 0.03;

    if (leftMoved && (this.frameCounter % 2 === 0 || Number.isNaN(this.lastLeftRayX))) {
      this.raycastTerrainHit(leftFootPos.x, leftFootPos.y, leftFootPos.z, this.cachedLeftHit);
      this.lastLeftRayX = leftFootPos.x;
      this.lastLeftRayZ = leftFootPos.z;
    }
    if (rightMoved && (this.frameCounter % 2 === 1 || Number.isNaN(this.lastRightRayX))) {
      this.raycastTerrainHit(rightFootPos.x, rightFootPos.y, rightFootPos.z, this.cachedRightHit);
      this.lastRightRayX = rightFootPos.x;
      this.lastRightRayZ = rightFootPos.z;
    }

    const adj = computeFootIKAdjustments({
      leftFootY: leftFootPos.y,
      rightFootY: rightFootPos.y,
      leftGroundY: this.cachedLeftHit.y,
      rightGroundY: this.cachedRightHit.y,
      // Terr-A's Body transform puts a planted ankle 0.21 m above
      // characterRoot, about 0.145 m above the collision surface.
      stanceFootY: this.rootNode.position.y + 0.21,
      footHeightOffset: 0.145,
      maxStepDown: 0.1,
      maxStepUp: 0.14,
    });

    this.lastGroundContact = adj.hasGroundContact;
    this.pelvisOffsetY += (adj.pelvisOffsetY * this.ikWeight - this.pelvisOffsetY) * 0.25;

    if (!adj.hasGroundContact) {
      this.decayLegOffsets(this.leftLeg);
      this.decayLegOffsets(this.rightLeg);
      return;
    }

    // Derive true anatomical character right & forward directly from live hip & toe bones
    // (immune to rootNode not rotating with characterBody or glTF scaling.z = -1)
    const lHipWorld = this.getBoneWorldPos(this.leftLeg.hipBone, this.tempHipPos);
    const rHipWorld = this.getBoneWorldPos(this.rightLeg.hipBone, this.tempKneePos);
    rHipWorld.subtractToRef(lHipWorld, this.tempRight);
    this.tempRight.y = 0;
    if (this.tempRight.lengthSquared() < 1e-6) {
      this.tempRight.set(1, 0, 0);
    } else {
      this.tempRight.normalize();
    }
    // Horizontal forward perpendicular to charRight
    this.tempForward.set(-this.tempRight.z, 0, this.tempRight.x);
    // A trailing toe can cross behind the ankle at push-off. The planted
    // foot still points forward, so resolve the sign from both feet.
    let facing = 0;
    if (this.leftLeg.toeBone) {
      const toe = this.getBoneWorldPos(this.leftLeg.toeBone, this.tempTargetFootPos);
      facing += Vector3.Dot(toe.subtractInPlace(leftFootPos), this.tempForward);
    }
    if (this.rightLeg.toeBone) {
      const toe = this.getBoneWorldPos(this.rightLeg.toeBone, this.tempTargetFootPos);
      facing += Vector3.Dot(toe.subtractInPlace(rightFootPos), this.tempForward);
    }
    if (facing < 0) this.tempForward.scaleInPlace(-1);

    this.applyLegIK(
      this.leftLeg,
      leftFootPos,
      adj.leftTargetY - adj.pelvisOffsetY,
      this.cachedLeftHit.normal,
      this.tempForward,
      this.tempRight,
      adj.isFlatGround ? 0 : adj.leftSupport
    );
    this.applyLegIK(
      this.rightLeg,
      rightFootPos,
      adj.rightTargetY - adj.pelvisOffsetY,
      this.cachedRightHit.normal,
      this.tempForward,
      this.tempRight,
      adj.isFlatGround ? 0 : adj.rightSupport
    );

    if (this.debugVisualsEnabled) {
      this.updateDebugVisuals();
    }
  }

  public setDebugVisuals(enabled: boolean): void {
    this.debugVisualsEnabled = enabled;
    if (!enabled) {
      this.disposeDebugVisuals();
    }
  }

  private disposeDebugVisuals(): void {
    this.debugLeftSphere?.dispose();
    this.debugRightSphere?.dispose();
    this.debugLeftLine?.dispose();
    this.debugRightLine?.dispose();
    this.debugForwardLine?.dispose();
    this.debugMat?.dispose();
    this.debugLeftSphere = null;
    this.debugRightSphere = null;
    this.debugLeftLine = null;
    this.debugRightLine = null;
    this.debugForwardLine = null;
    this.debugMat = null;
  }

  private updateDebugVisuals(): void {
    if (!this.leftLeg || !this.rightLeg) return;
    if (!this.debugMat) {
      this.debugMat = new StandardMaterial('ik_debug_mat', this.scene);
      this.debugMat.emissiveColor = new Color3(0, 1, 0.4);
      this.debugMat.disableLighting = true;
    }

    const lHip = this.getBoneWorldPos(this.leftLeg.hipBone, new Vector3());
    const lKnee = this.getBoneWorldPos(this.leftLeg.kneeBone, new Vector3());
    const lFoot = this.getBoneWorldPos(this.leftLeg.footBone, new Vector3());
    const rHip = this.getBoneWorldPos(this.rightLeg.hipBone, new Vector3());
    const rKnee = this.getBoneWorldPos(this.rightLeg.kneeBone, new Vector3());
    const rFoot = this.getBoneWorldPos(this.rightLeg.footBone, new Vector3());

    if (!this.debugLeftSphere) {
      this.debugLeftSphere = MeshBuilder.CreateSphere('ik_dbg_left', { diameter: 0.1 }, this.scene);
      this.debugLeftSphere.material = this.debugMat;
      this.debugLeftSphere.isPickable = false;
    }
    if (!this.debugRightSphere) {
      this.debugRightSphere = MeshBuilder.CreateSphere(
        'ik_dbg_right',
        { diameter: 0.1 },
        this.scene
      );
      this.debugRightSphere.material = this.debugMat;
      this.debugRightSphere.isPickable = false;
    }

    this.debugLeftSphere.position.set(lFoot.x, this.cachedLeftHit.y ?? lFoot.y, lFoot.z);
    this.debugRightSphere.position.set(rFoot.x, this.cachedRightHit.y ?? rFoot.y, rFoot.z);

    this.debugLeftLine?.dispose();
    this.debugLeftLine = MeshBuilder.CreateLines(
      'ik_dbg_left_chain',
      { points: [lHip, lKnee, lFoot] },
      this.scene
    );
    this.debugLeftLine.color = new Color3(0, 1, 1);

    this.debugRightLine?.dispose();
    this.debugRightLine = MeshBuilder.CreateLines(
      'ik_dbg_right_chain',
      { points: [rHip, rKnee, rFoot] },
      this.scene
    );
    this.debugRightLine.color = new Color3(1, 0.8, 0);

    const hipMid = Vector3.Center(lHip, rHip);
    this.debugForwardLine?.dispose();
    this.debugForwardLine = MeshBuilder.CreateLines(
      'ik_dbg_forward',
      { points: [hipMid, hipMid.add(this.tempForward.scale(0.8))] },
      this.scene
    );
    this.debugForwardLine.color = new Color3(0.2, 1, 0.2);
  }

  public getAnatomyAudit() {
    if (!this.leftLeg || !this.rightLeg) {
      return null;
    }
    const measureLeg = (chain: LegChain) => {
      const hip = this.getBoneWorldPos(chain.hipBone, new Vector3());
      const knee = this.getBoneWorldPos(chain.kneeBone, new Vector3());
      const foot = this.getBoneWorldPos(chain.footBone, new Vector3());
      const thigh = hip.subtract(knee).normalize();
      const shin = foot.subtract(knee).normalize();
      const angleDeg =
        (Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(thigh, shin)))) * 180) / Math.PI;
      const mid = Vector3.Center(hip, foot);
      const kneeOffset = knee.subtract(mid);
      const kneeForwardOffset = Vector3.Dot(kneeOffset, this.tempForward);
      return {
        kneeAngleDeg: +angleDeg.toFixed(1),
        kneeForwardOffset: +kneeForwardOffset.toFixed(4),
        smoothHipPitch: +chain.smoothHipPitch.toFixed(3),
        smoothKneePitch: +chain.smoothKneePitch.toFixed(3),
        hipFlexSign: chain.hipFlexSign,
        kneeBendSign: chain.kneeBendSign,
        // Knee must stay within [70°, 180°] and never bend behind the hip-foot line
        valid: angleDeg >= 70 && angleDeg <= 180 && kneeForwardOffset >= -0.005,
      };
    };

    const left = measureLeg(this.leftLeg);
    const right = measureLeg(this.rightLeg);
    return {
      left,
      right,
      pelvisOffsetY: +this.pelvisOffsetY.toFixed(3),
      slopeDeltaY:
        this.cachedLeftHit.y !== null && this.cachedRightHit.y !== null
          ? +(this.cachedLeftHit.y - this.cachedRightHit.y).toFixed(3)
          : 0,
      anatomyValid: left.valid && right.valid,
    };
  }

  public getPelvisOffsetY(): number {
    return this.pelvisOffsetY;
  }

  public getDebugState() {
    return {
      enabled: this.enabled,
      ikWeight: +this.ikWeight.toFixed(3),
      pelvisOffsetY: +this.pelvisOffsetY.toFixed(3),
      hasGroundContact: this.lastGroundContact,
    };
  }

  public dispose(): void {
    this.enabled = false;
    this.disposeDebugVisuals();
    this.leftLeg = null;
    this.rightLeg = null;
  }
}
