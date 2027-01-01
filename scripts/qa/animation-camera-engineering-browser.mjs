// Standalone render-only fixture; no colony or player-controlled drop claims.
import { createPinia, setActivePinia } from 'pinia';
import {
  Engine,
  Scene,
  Matrix,
  Mesh,
  MeshBuilder,
  Color3,
  StandardMaterial,
  HemisphericLight,
  DirectionalLight,
  Vector3,
  Quaternion,
  Animation,
  AnimationGroup,
  PickingInfo,
  LoadAssetContainerAsync,
  FreeCamera,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { mountTerrA } from '../../src/models/common/character/TerrA';
import { mountHeadLook, landingRollGazeWeight } from '../../src/models/common/character/HeadLook';
import { mountPlayerHeadPose, getPlayerHeadPose } from '../../src/models/common/character/HeadPose';
import { strike, actionMotionSnapshot } from '../../src/models/common/character/ToolMotion';
import Camera from '../../src/models/playerSelf/Camera';
import { landingRollDurationMs } from '../../src/models/common/character/Animation';
import {
  animationCameraDirector,
  animationCameraSnapshot,
  landingRollCamera,
} from '../../src/models/playerSelf/AnimationCamera';
import { usePlayerStore } from '../../src/stores/playerStore';
import { useInventoryStore } from '../../src/stores/inventoryStore';
import { usePlayerCameraStore } from '../../src/stores/playerCameraStore';
import { useAppStore } from '../../src/stores/appStore';
window.createAnimationCameraFixture = async (touch = false) => {
  setActivePinia(createPinia());
  const canvas = document.getElementById('canvas'),
    engine = new Engine(canvas, true),
    scene = new Scene(engine);
  window.scene = scene;
  window.engine = engine;
  window.average = 1;
  window.terrainManager = { sampleHeightAtEngine: () => ({ y: 0.06 }) };
  useAppStore().isMobile = touch;
  useAppStore().isWorldLoading = false;
  const id = 'engineering-eye',
    players = usePlayerStore();
  players.setPlayerId(id);
  players.addPlayer(id, Color3.White());
  players.setIsFlying(id, false);
  const inventory = useInventoryStore();
  inventory.currentPlayerId = id;
  const foot = MeshBuilder.CreateBox(
    'playerFoot_' + id,
    { height: 1.78, width: 0.6, depth: 0.6 },
    scene
  );
  foot.position.y = 1.02;
  foot.isVisible = false;
  foot.isPickable = false;
  const aim = MeshBuilder.CreateBox('playerHead_' + id, { size: 0.1 }, scene);
  aim.position.y = 2.22;
  aim.isVisible = false;
  aim.isPickable = false;
  aim.rotation.x = 0.12;
  // Match ContainerManager + Character.setMeshes: instantiate the shipped player
  // graph, retain its imported parent hierarchy, then reset only root and Body.
  const asset = await LoadAssetContainerAsync(
    '/resources/graphics/characters/SpaceGirl.glb',
    scene
  );
  asset.removeAllFromScene();
  const entries = asset.instantiateModelsToScene((name) => name, false, {
    doNotInstantiate: false,
  });
  const root = entries.rootNodes[0];
  root.id = root.name = 'characterRoot_' + id;
  const skeleton = entries.skeletons[0];
  const torso = root.getChildMeshes().find((m) => m.name === 'Body');
  if (!torso) throw Error('Shipped player Body missing');
  torso.id = torso.name = 'characterBody_' + id;
  torso.rotationQuaternion = null;
  torso.resetLocalMatrix();
  torso.isVisible = false;
  // Match Character.setMeshes reset order; then Rotation's initial heading.
  root.rotationQuaternion = null;
  root.resetLocalMatrix();
  root.checkCollisions = false;
  torso.rotation.y = foot.rotation.y;
  for (const mesh of root.getChildMeshes()) {
    mesh.isPickable = false;
    mesh.checkCollisions = false;
  }
  const groups = entries.animationGroups;
  for (const g of groups) g.name += '_' + id;
  const fits = mountTerrA(root, skeleton, groups),
    look = mountHeadLook(skeleton, aim, torso),
    binding = mountPlayerHeadPose(scene, id, skeleton, root, aim, torso);
  if (!fits || !look || !binding) throw Error('Real rig binding failed');
  const floor = MeshBuilder.CreateGround('engineering-floor', { width: 20, height: 20 }, scene);
  floor.position.y = 0.06;
  floor.metadata = { isTerrainChunk: true };
  floor.checkCollisions = true;
  new HemisphericLight('sky', new Vector3(0, 1, 0), scene).intensity = 0.9;
  new DirectionalLight('key', new Vector3(-0.4, -1, 0.5), scene).intensity = 1.3;
  scene.clearColor.set(0.42, 0.49, 0.55, 1);
  usePlayerCameraStore().mode = 'first-person';
  const camera = new Camera();
  window.camera = camera;
  const director = animationCameraDirector(scene, id),
    state = { clip: 'Idle', phase: 0.5, roll: 0, fall: 0 };
  let active, eyeClip, lease, actionTarget, liveRoll;
  const select = (clip, phase) => {
    const next = groups.find((g) => g.name === clip + '_' + id);
    if (!next) throw Error('Missing clip ' + clip);
    if (active !== next) {
      for (const g of groups) g.stop();
      active = next;
      active.start(false, 0);
      active.weight = 1;
    }
    state.clip = clip;
    state.phase = phase;
    active.goToFrame(active.from + (active.to - active.from) * phase);
  };
  select('Idle', 0.5);
  scene.onBeforeRenderObservable.add(() => {
    look.prepare();
    root.position.set(foot.position.x, foot.position.y - (1.78 / 2 + 0.13), foot.position.z);
    root.rotation.set(0, 0, 0);
    if (liveRoll) {
      state.roll = Math.min(1, (performance.now() - liveRoll.start) / landingRollDurationMs);
      state.phase = (active.getCurrentFrame() - active.from) / Math.max(1, active.to - active.from);
    } else if (active) active.goToFrame(active.from + (active.to - active.from) * state.phase);
    fits(state.roll, state.fall);
    const gaze = landingRollGazeWeight(state.roll);
    look(gaze);
    binding.publish(gaze);
  });
  engine.runRenderLoop(() => scene.render());
  window.addEventListener('resize', () => engine.resize());
  const vector = (v) => v && { x: v.x, y: v.y, z: v.z },
    matrixError = (a, b) => Math.max(...Array.from(a.m, (v, i) => Math.abs(v - b.m[i])));
  const read = () => {
    const p = getPlayerHeadPose(scene, id),
      cam = camera.babylonCamera;
    const projected =
      actionTarget &&
      Vector3.Project(
        actionTarget.position,
        Matrix.Identity(),
        scene.getTransformMatrix(),
        scene.activeCamera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
      );
    const targetDirection = actionTarget?.position.subtract(cam.position).normalize();
    const expected =
      p?.cameraRotation &&
      Vector3.TransformNormal(
        Vector3.Forward(),
        Matrix.Compose(Vector3.One(), p.cameraRotation, Vector3.Zero())
      );
    const shot = animationCameraSnapshot(scene, id, true).pose;
    const firstPerson = usePlayerCameraStore().mode === 'first-person';
    const expectedShotRotation =
      shot &&
      (firstPerson && p?.cameraRotation
        ? Quaternion.Slerp(
            p.cameraRotation,
            Quaternion.FromArray(shot.rotation),
            shot.weight
          ).normalize()
        : shot.weight >= 0.999999
          ? Quaternion.FromArray(shot.rotation).normalize()
          : undefined);
    let expectedShotPosition;
    if (shot && usePlayerCameraStore().mode === 'first-person' && p?.valid) {
      const destination = Vector3.FromArray(shot.position);
      // Independent curve formula; this scene has only the declared flat floor.
      if (shot.blendArc) {
        expectedShotPosition = Vector3.Lerp(p.position, destination, shot.weight).add(
          Vector3.FromArray(shot.blendArc).scale(Math.sin(Math.PI * shot.weight))
        );
        if (shot.focus[1] >= floor.position.y - 0.6)
          expectedShotPosition.y = Math.max(expectedShotPosition.y, floor.position.y + 0.18);
      } else {
        if (shot.focus[1] >= floor.position.y - 0.6)
          destination.y = Math.max(destination.y, floor.position.y + 0.18);
        expectedShotPosition = Vector3.Lerp(p.position, destination, shot.weight);
      }
    }
    return {
      time: performance.now(),
      frame: scene.getFrameId(),
      mode: usePlayerCameraStore().mode,
      state: { ...state },
      eye: vector(binding.eye.getAbsolutePosition()),
      head: vector(p?.headPosition),
      headRotation: p?.headRotation.asArray(),
      eyeRotation: p?.eyeRotation.asArray(),
      publishedEye: vector(p?.position),
      poseFrame: p?.frame,
      valid: p?.valid,
      camera: vector(cam.position),
      cameraQuaternion: (
        cam.rotationQuaternion ??
        Quaternion.RotationYawPitchRoll(cam.rotation.y, cam.rotation.x, cam.rotation.z)
      ).asArray(),
      forward: vector(cam.getForwardRay().direction),
      expectedForward: vector(expected),
      up: vector(Vector3.TransformNormal(Vector3.Up(), cam.getWorldMatrix()).normalize()),
      expectedUp:
        p &&
        vector(
          Vector3.TransformNormal(
            Vector3.Up(),
            Matrix.Compose(Vector3.One(), p.cameraRotation, Vector3.Zero())
          ).normalize()
        ),
      director: animationCameraSnapshot(scene, id, true),
      expectedShotQuaternion: expectedShotRotation?.asArray(),
      expectedShotPosition: vector(expectedShotPosition),
      animationCameraInputBlocked: camera.isAnimationCameraInputBlocked,
      animationCameraActive: camera.isAnimationCameraActive,
      playerCameraActive: scene.activeCamera === cam,
      transformError: matrixError(
        scene.getTransformMatrix(),
        scene.activeCamera.getViewMatrix().multiply(scene.activeCamera.getProjectionMatrix())
      ),
      viewError: matrixError(scene.getViewMatrix(), scene.activeCamera.getViewMatrix()),
      projectionError: matrixError(
        scene.getProjectionMatrix(),
        scene.activeCamera.getProjectionMatrix()
      ),
      target: actionTarget && {
        position: vector(actionTarget.position),
        projected: vector(projected),
        renderWidth: engine.getRenderWidth(),
        renderHeight: engine.getRenderHeight(),
        projectedInView:
          projected.z >= 0 &&
          projected.z <= 1 &&
          projected.x >= 0 &&
          projected.x <= engine.getRenderWidth() &&
          projected.y >= 0 &&
          projected.y <= engine.getRenderHeight(),
        facingDot: Vector3.Dot(targetDirection, cam.getForwardRay().direction),
      },
      motion: actionMotionSnapshot(scene),
      eyeLocalPosition: vector(binding.eye.position),
      eyeLocalRotation: binding.eye.rotationQuaternion?.asArray(),
      eyeNodeId: binding.eye.id,
      eyeParent: binding.eye.parent?.id,
      eyeMountParent: binding.eyeMount.parent?.name,
    };
  };
  const frames = [];
  const token = scene.onAfterRenderObservable.add(() => {
    if (frames.length < 12000) frames.push(read());
  });
  const waitFrames = () =>
    new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  window.animationCameraFixture = {
    clips: groups.map((g) => g.name.replace('_' + id, '')),
    async sample({
      clip = 'Idle',
      phase = 0.5,
      mode = 'first-person',
      roll = 0,
      fall = 0,
      pitch = 0.12,
      yaw = 0,
    }) {
      select(clip, phase);
      state.roll = roll;
      state.fall = fall;
      aim.rotation.set(pitch, yaw, 0);
      usePlayerCameraStore().mode = mode;
      await waitFrames();
      return read();
    },
    async productionParity() {
      const current = await this.sample({ clip: 'Idle', phase: 0.5, mode: 'third-person' });
      const joint = (name) =>
        skeleton.bones
          .find((b) => b.name.split(':').pop() === name)
          ?.getTransformNode()
          ?.computeWorldMatrix(true)
          .getTranslation();
      const headTop = joint('HeadTop_End'),
        leftToe = joint('LeftToeBase'),
        rightToe = joint('RightToeBase');
      const headUp = Vector3.TransformNormal(
        Vector3.Up(),
        Matrix.Compose(Vector3.One(), getPlayerHeadPose(scene, id).headRotation, Vector3.Zero())
      ).normalize();
      return {
        ...current,
        floorY: floor.position.y,
        headTop: vector(headTop),
        leftToe: vector(leftToe),
        rightToe: vector(rightToe),
        headUp: vector(headUp),
        skeletalHeight:
          headTop && leftToe && rightToe ? headTop.y - Math.min(leftToe.y, rightToe.y) : null,
        visibleShells: scene.meshes
          .filter((m) => m.skeleton === skeleton && m.isVisible && m.name.startsWith('Terr-A'))
          .map((m) => m.name),
      };
    },
    async eyeSample(phase) {
      select('Idle', 0.5);
      state.roll = state.fall = 0;
      aim.rotation.set(0.12, 0, 0);
      usePlayerCameraStore().mode = 'first-person';
      if (!eyeClip) {
        const p = new Animation(
          'authored eye position',
          'position',
          30,
          Animation.ANIMATIONTYPE_VECTOR3,
          Animation.ANIMATIONLOOPMODE_CONSTANT
        );
        p.setKeys([
          { frame: 0, value: Vector3.Zero() },
          { frame: 30, value: new Vector3(0.035, 0.025, 0.02) },
        ]);
        const q = new Animation(
          'authored eye turn',
          'rotationQuaternion',
          30,
          Animation.ANIMATIONTYPE_QUATERNION,
          Animation.ANIMATIONLOOPMODE_CONSTANT
        );
        q.setKeys([
          { frame: 0, value: Quaternion.Identity() },
          { frame: 30, value: Quaternion.RotationYawPitchRoll(0.12, -0.08, 0.05) },
        ]);
        eyeClip = new AnimationGroup('authored-eye-anchor', scene);
        eyeClip.addTargetedAnimation(p, binding.eye);
        eyeClip.addTargetedAnimation(q, binding.eye);
        eyeClip.start(false);
        eyeClip.pause();
      }
      eyeClip.goToFrame(phase * 30);
      await waitFrames();
      return read();
    },
    async resetEye() {
      eyeClip?.stop();
      eyeClip?.dispose();
      eyeClip = undefined;
      binding.eye.position.set(0, 0, 0);
      binding.eye.rotationQuaternion.copyFrom(Quaternion.Identity());
      await waitFrames();
    },
    async startRoll() {
      director.cancel();
      const front = usePlayerCameraStore().mode === 'first-person';
      lease = director.play({
        owner: 'engineering-roll-seek',
        maxDurationMs: 5000,
        blendInMs: 0,
        blendOutMs: 160,
        sample: (context) => landingRollCamera(context, state.roll, front),
      });
      return read();
    },
    async playRoll(mode = 'first-person') {
      await this.sample({ clip: 'JumpFinish', phase: 0, mode, pitch: 0.12 });
      const before = read(),
        from = frames.length;
      active.speedRatio = 0.63;
      liveRoll = { start: performance.now() };
      await this.startRoll();
      await new Promise((resolve) => setTimeout(resolve, landingRollDurationMs));
      liveRoll = undefined;
      state.roll = 0;
      state.phase = (active.getCurrentFrame() - active.from) / Math.max(1, active.to - active.from);
      active.speedRatio = 0;
      lease.release();
      // Hold the actual final authored pose, avoiding an artificial Idle cut.
      await new Promise((resolve) => setTimeout(resolve, 230));
      await waitFrames();
      const after = read();
      return { durationMs: landingRollDurationMs, before, frames: frames.slice(from), after };
    },
    async releaseRoll() {
      lease?.release();
      state.roll = state.fall = 0;
      select('Idle', 0.5);
      await new Promise((r) => setTimeout(r, 230));
      await waitFrames();
      return read();
    },
    async menu(open) {
      useAppStore().menuOpen = open;
      await waitFrames();
      return read();
    },
    async foreign() {
      const other = new FreeCamera('engineering-foreign', new Vector3(0, 3, -5), scene);
      other.setTarget(new Vector3(0, 1, 0));
      scene.activeCamera = other;
      await waitFrames();
      const during = read();
      scene.activeCamera = camera.babylonCamera;
      other.dispose();
      await waitFrames();
      return { during, after: read() };
    },
    async expiry() {
      director.cancel();
      const front = usePlayerCameraStore().mode === 'first-person';
      director.play({
        owner: 'engineering-expiry',
        maxDurationMs: 250,
        blendInMs: 0,
        blendOutMs: 0,
        sample: (context) => landingRollCamera(context, 0.5, front),
      });
      await new Promise((r) => setTimeout(r, 380));
      await waitFrames();
      return read();
    },
    async stroke({ kind, mode = 'first-person' }) {
      director.cancel();
      select('Idle', 0.5);
      state.roll = state.fall = 0;
      aim.rotation.set(0.12, 0, 0);
      usePlayerCameraStore().mode = mode;
      const held = ['Collect', 'Scoop'].includes(kind)
        ? null
        : kind === 'Pick'
          ? 'pickaxe'
          : 'shovel';
      inventory.items = [];
      inventory.activeHotbarSlot = 0;
      if (held) {
        const item = inventory.createItemFromId(held, 1);
        item.position = { type: 'hotbar', index: 0 };
        inventory.items = [item];
      }
      await waitFrames();
      actionTarget = MeshBuilder.CreateBox('engineering-target', { size: 0.1 }, scene);
      actionTarget.position.set(0, 0.14, 0.65);
      const material = new StandardMaterial('engineering-target-marker', scene);
      material.diffuseColor = new Color3(0.75, 0.08, 0.65);
      material.emissiveColor = new Color3(0.2, 0.01, 0.15);
      actionTarget.material = material;
      if (kind !== 'Collect') actionTarget.metadata = { isTerrainChunk: true };
      // Align ordinary look intent before the stroke. Never move the camera or
      // update intent during contact: actual authored head motion remains visible.
      for (let i = 0; i < 3; i++) {
        const pose = getPlayerHeadPose(scene, id);
        const desired = actionTarget.position.subtract(pose.position).normalize();
        const actual = Vector3.TransformNormal(
          Vector3.Forward(),
          Matrix.Compose(Vector3.One(), pose.cameraRotation, Vector3.Zero())
        ).normalize();
        aim.rotation.x = Math.max(
          -Math.PI / 2,
          Math.min(
            Math.PI / 2,
            aim.rotation.x +
              Math.atan2(-desired.y, Math.hypot(desired.x, desired.z)) -
              Math.atan2(-actual.y, Math.hypot(actual.x, actual.z))
          )
        );
        const yaw = Math.atan2(desired.x, desired.z) - Math.atan2(actual.x, actual.z);
        aim.rotation.y += Math.atan2(Math.sin(yaw), Math.cos(yaw));
        await waitFrames();
      }
      const before = read(),
        lookIntent = aim.rotation.asArray();
      const hit = new PickingInfo();
      hit.hit = true;
      hit.pickedMesh = actionTarget;
      hit.pickedPoint = actionTarget.position.clone();
      const from = frames.length,
        result = await strike(hit, kind);
      await new Promise((r) => setTimeout(r, 500));
      const observed = frames.slice(from),
        after = read();
      return { result, frames: observed, before, lookIntent, after };
    },
    clearTarget() {
      actionTarget?.dispose(false, true);
      actionTarget = undefined;
    },
    read,
    frames,
    dispose() {
      engine.stopRenderLoop();
      scene.onAfterRenderObservable.remove(token);
      camera.cleanup();
      look.dispose();
      binding.dispose();
      entries.dispose();
      asset.dispose();
      scene.dispose();
      engine.dispose();
      return {
        headPoseRemoved: !getPlayerHeadPose(scene, id),
        director: animationCameraSnapshot(scene, id, true),
        animationCameraInputBlocked: camera.isAnimationCameraInputBlocked,
      };
    },
  };
  await waitFrames();
  return window.animationCameraFixture.read();
};
