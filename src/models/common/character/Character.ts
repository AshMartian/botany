import { resetCharacterRig } from './RigOrigin';
import { mountEmotePose } from '@/services/shared/EmotePose';
import { socialState, performEmote } from '@/services/shared/SocialClient';
import { detailModel } from '@/models/scene/SurfaceMaterials';
import { mountTerrA } from './TerrA';
import {
  AbstractMesh,
  Mesh,
  Nullable,
  Observer,
  Scene,
  Color3,
  Color4,
  ParticleSystem,
  Vector3,
  Texture,
  PBRMaterial,
} from '@babylonjs/core';
import Animation from './Animation';
import { landingRollGazeWeight, mountHeadLook } from './HeadLook';
import { mountPlayerHeadPose } from './HeadPose';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import ContainerManager from '@/models/scene/ContainerManager';
import Rotation from './Rotation';
import PlayerIKController from './PlayerIKController';
import { usePlayerStore, Player } from '@/stores/playerStore';
import PlayerSound from '@/models/sounds/Player';

export default class Character {
  scene: Scene;
  mesh: AbstractMesh | undefined;
  meshFoot: Mesh;
  meshHead?: AbstractMesh;
  meshBody?: AbstractMesh;
  meshRoot?: AbstractMesh;
  playerId: string;
  meshBodyId: string;
  meshRootId: string;
  observer?: Nullable<Observer<Scene>>;
  animation?: Animation;
  rotation?: Rotation;
  ikController?: PlayerIKController;
  private fitShell?: (roll?: number, fall?: number) => void;
  private look?: ReturnType<typeof mountHeadLook>;
  private headPose?: ReturnType<typeof mountPlayerHeadPose>;
  private emotePose?: () => boolean;
  offsetY: number;
  statePlayer: Player;
  particleSystem: ParticleSystem;
  blockedOtherSounds = false;
  private instantiatedEntries: { dispose: () => void } | null = null;
  private isDisposed = false;
  private visualMeshes: AbstractMesh[] = [];
  private particleEmitterPos = new Vector3();
  constructor(playerId: string) {
    this.scene = globalThis.scene;
    this.playerId = playerId;
    const store = usePlayerStore();
    const player = store.getPlayer(playerId);
    if (!player) throw Error('Character requires an existing player ' + playerId);
    this.statePlayer = player;
    this.meshFoot = this.scene.getMeshById('playerFoot_' + playerId) as Mesh;
    this.meshHead = this.scene.getMeshById('playerHead_' + playerId) as AbstractMesh;
    this.meshBodyId = 'characterBody_' + this.playerId;
    this.meshRootId = 'characterRoot_' + this.playerId;

    const boundingInfo = this.meshFoot.getBoundingInfo();
    this.offsetY = (boundingInfo.maximum.y - boundingInfo.minimum.y) / 2 + 0.13;
    this.particleSystem = new ParticleSystem('particles', 100, this.scene);
    this.createSmokeParticles();
  }

  load(callback: any) {
    const path = import.meta.env.VUE_APP_RESOURCES_PATH + 'graphics/characters/';
    const store = usePlayerStore();

    const player = store.getPlayer(this.playerId);
    if (!player) {
      console.error('Player not found in store');
      return;
    }
    const assetContainer = ContainerManager.getContainer(player.character, path);

    assetContainer.then((container) => {
      if (this.isDisposed) {
        container?.dispose();
        return;
      }

      if (!container) {
        throw 'Not found container: ' + path + player.character;
      }

      // Dispose any leftover character root with the same ID to guarantee no duplicate meshes
      const existingRoot =
        this.scene.getMeshById(this.meshRootId) || this.scene.getMeshByName(this.meshRootId);
      if (existingRoot) {
        existingRoot.dispose(false, true);
      }

      this.instantiatedEntries = container;

      const rootMesh = container.rootNodes[0];
      rootMesh.id = this.meshRootId;
      rootMesh.name = this.meshRootId;

      this.visualMeshes = [];

      container.rootNodes[0].getChildMeshes().forEach((mesh) => {
        if (mesh.name == 'Hair') {
          const material = new PBRMaterial('Hair_' + this.playerId, this.scene);
          const skinColor = player.skinColor;

          material.albedoColor = new Color3(skinColor.r, skinColor.g, skinColor.b);
          material.roughness = 1.0;
          mesh.material = material;
        }

        if (mesh.name == 'Body') {
          mesh.id = this.meshBodyId;
          mesh.name = this.meshBodyId;
          mesh.isVisible = false;
          mesh.receiveShadows = false;
          globalThis.shadowGenerator?.removeShadowCaster(mesh, false);
          return;
        }

        detailModel(mesh);
        mesh.id = mesh.id + '_' + this.playerId;
        mesh.name = mesh.name + '_' + this.playerId;
        mesh.outlineWidth = 0.005;
        mesh.outlineColor = new Color3(0, 0, 0);
        mesh.renderOutline = true;
        mesh.receiveShadows = false;

        if (globalThis.shadowGenerator && mesh.getTotalVertices() > 0) {
          globalThis.shadowGenerator.addShadowCaster(mesh, false);
          this.visualMeshes.push(mesh);
        }
      });

      container.animationGroups.forEach((animationGroup) => {
        animationGroup.name = animationGroup.name + '_' + this.playerId;
      });

      this.setMeshes();
      if (this.playerId === store.selfPlayerId && this.meshRoot && container.skeletons[0])
        this.fitShell = mountTerrA(
          this.meshRoot,
          container.skeletons[0],
          container.animationGroups
        );
      if (
        this.playerId === store.selfPlayerId &&
        this.meshHead &&
        this.meshBody &&
        container.skeletons[0]
      )
        this.look = mountHeadLook(container.skeletons[0], this.meshHead, this.meshBody);
      if (this.playerId === store.selfPlayerId && this.meshRoot && container.skeletons[0])
        this.emotePose = mountEmotePose(
          this.meshRoot,
          container.skeletons[0],
          () => socialState.emote
        );
      this.setAnimations();
      this.setIK(container.skeletons[0]);
      if (
        this.playerId === store.selfPlayerId &&
        this.meshRoot &&
        this.meshHead &&
        this.meshBody &&
        container.skeletons[0]
      )
        this.headPose = mountPlayerHeadPose(
          this.scene,
          this.playerId,
          container.skeletons[0],
          this.meshRoot,
          this.meshHead,
          this.meshBody
        );
      this.setSounds();

      this.observer = this.scene.onBeforeRenderObservable.add(() => {
        this.beforeRender();
      });

      // Log shadow casters after everything is set up
      this.logShadowCastersCount();

      // Ensure meshes are fully ready before callback
      if (this.meshHead && this.meshFoot && this.meshBody) {
        // Force compute world matrix and update bounds
        this.meshHead.computeWorldMatrix(true);
        this.meshFoot.computeWorldMatrix(true);
        this.meshBody.computeWorldMatrix(true);

        // Signal that character is fully loaded
        callback();
      } else {
        console.error('Character meshes not fully initialized');
      }
    });
  }

  setMeshes() {
    const meshBody = this.scene.getMeshById(this.meshBodyId);
    const meshRoot = this.scene.getMeshById(this.meshRootId);

    if (!meshBody) {
      throw 'Not found mesh Player Body';
    }

    if (!this.meshFoot) {
      throw 'Not found mesh Player Foot';
    }

    if (!meshRoot) {
      throw 'Not found mesh Root';
    }

    this.meshBody = meshBody;
    this.meshBody.checkCollisions = false;
    this.meshBody.isVisible = false;

    this.meshRoot = meshRoot;
    this.meshRoot.checkCollisions = false;
    this.meshRoot.id = this.meshRootId;
    this.meshRoot.name = this.meshRootId;
    resetCharacterRig(this.meshRoot, this.meshBody);

    this.meshRoot.getChildMeshes().forEach((mesh) => {
      mesh.id = mesh.name;
      mesh.isPickable = false;
      mesh.checkCollisions = false;
    });
  }

  private setAnimations() {
    this.animation = new Animation(this.playerId);
    this.rotation = new Rotation(this.playerId);
  }

  private setIK(skeleton?: import('@babylonjs/core').Skeleton) {
    if (!this.meshRoot) return;
    const childMeshes = this.meshRoot.getChildMeshes(false);
    const skinnedMesh = childMeshes.find((m) => !!m.skeleton) ?? childMeshes[0];
    const activeSkeleton = skeleton ?? skinnedMesh?.skeleton ?? null;

    if (skinnedMesh && activeSkeleton) {
      this.ikController = new PlayerIKController({
        scene: this.scene,
        skinnedMesh,
        skeleton: activeSkeleton,
        rootNode: this.meshRoot,
        playerId: this.playerId,
        isFlyingProvider: () => this.statePlayer?.move?.isFlying ?? false,
      });
      (this.meshRoot as any).metadata = {
        ...(this.meshRoot.metadata || {}),
        ikController: this.ikController,
      };
    }
  }

  private setSounds() {
    // const store = usePlayerStore();
    // const player = store.getPlayer(this.playerId);
    // const sound = new PlayerSound(this.playerId);
    // store.$onAction(
    //   ({
    //     name, // name of the action
    //     store, // store instance, same as `someStore`
    //     args, // array of parameters passed to the action
    //     after, // hook after the action returns or resolves
    //     onError, // hook if the action throws or rejects
    //   }) => {
    //     if (!player.move.isFlying) {
    //       if (type === 'isFlying') {
    //         sound.stopWalk();
    //         sound.stopSprint();
    //         this.blockedOtherSounds = true;
    //         sound.playJumpFinish();
    //         setTimeout(() => {
    //           this.blockedOtherSounds = false;
    //           this.playSoundByState(player, sound);
    //         }, 150);
    //         return;
    //       }
    //       this.playSoundByState(player, sound);
    //       return;
    //     }
    //     sound.stopWalk();
    //     sound.stopSprint();
    //     sound.stopJumpFinish();
    //   }
    // );
  }

  private playSoundByState(player: Player, sound: PlayerSound) {
    if (!this.blockedOtherSounds) {
      // Check if player is sprinting (either from keyboard or joystick)
      if (
        player.move.forward.sprint &&
        (player.move.speedType == 'Run' || player.move.speedType == 'Sprint')
      ) {
        sound.stopWalk();
        sound.playSprint();
        return;
      }

      if (player.move.speedType == 'Run') {
        sound.stopSprint();
        sound.playRun();
        return;
      }

      if (player.move.speedType == 'Sprint') {
        sound.stopWalk();
        sound.playSprint();
        return;
      }

      if (player.move.speedType == 'Idle') {
        sound.stopWalk();
        sound.stopSprint();
      }
    }
  }

  private createSmokeParticles() {
    this.particleSystem.particleTexture = new Texture(
      './resources/graphics/textures/smoke.png',
      this.scene
    );
    this.particleSystem.minEmitBox = new Vector3(-0.2, -0.1, -0.2); // Starting all from
    this.particleSystem.maxEmitBox = new Vector3(0.1, 0.1, 0.1); // To...
    this.particleSystem.colorDead = new Color4(0, 0, 0, 0);
    this.particleSystem.gravity = new Vector3(0, -3, 0);
    this.particleSystem.minSize = 0.03;
    this.particleSystem.maxSize = 0.1;
    this.particleSystem.minLifeTime = 0.1;
    this.particleSystem.maxLifeTime = 0.5;
    this.particleSystem.emitRate = 100;
    this.particleSystem.addSizeGradient(0, 0.1, 0.3); //size range at start of particle lifetime
    this.particleSystem.addSizeGradient(1.0, 1, 2); //size range at end of particle lifetime
    this.particleSystem.addColorGradient(0, new Color4(0.52, 0.3, 0.2, 0.2)); //color at start of particle lifetime
    this.particleSystem.addColorGradient(1, new Color4(1, 0.9, 0.9, 0)); //color at end of particle lifetime
    this.particleSystem.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    const store = usePlayerStore();

    if (!store.selfPlayerId) return;
    store.subscribe(store.selfPlayerId, (type: string) => {
      if (type === 'isFlying') {
        if (!this.statePlayer.move.isFlying) {
          this.particleSystem.start();

          setTimeout(() => {
            this.particleSystem.stop();
          }, 300);
        }
      }
    });
  }

  private beforeRender() {
    if (this.meshRoot && this.meshFoot) {
      this.meshRoot.position.x = this.meshFoot.position.x;
      this.meshRoot.position.z = this.meshFoot.position.z;
      // Sample this frame's animated pose at the current collision body,
      // before applying the pelvis correction. Never feed it back into IK.
      this.meshRoot.position.y = this.meshFoot.position.y - this.offsetY;
      const roll = this.animation?.rollPhase ?? 0;
      if (!roll) {
        this.ikController?.update();
        this.meshRoot.position.y += this.ikController?.getPelvisOffsetY() ?? 0;
      }
      this.fitShell?.(roll, this.animation?.falling);
      if (
        this.statePlayer.move.forward.isMoving ||
        this.statePlayer.move.jumpRunning ||
        this.statePlayer.move.isFlying
      ) {
        if (socialState.emote) {
          socialState.emote = null;
          void performEmote(null);
        }
      } else this.emotePose?.();
      if (this.playerId === usePlayerStore().selfPlayerId) {
        if (usePlayerCameraStore().mode === 'first-person' && this.meshBody)
          this.meshBody.rotation.y = this.meshFoot.rotation.y;
        // Ease gaze out before the tumble and back in during standing recovery.
        // The camera shot can pull out without snapping the attached eye mount.
        if (!socialState.emote) this.look?.(landingRollGazeWeight(roll));
        this.headPose?.publish(socialState.emote ? 0 : (this.look?.getWeight() ?? 1));
      }

      if (this.particleSystem.isAlive()) {
        this.particleEmitterPos.set(
          this.meshFoot.position.x,
          this.meshFoot.position.y - this.offsetY,
          this.meshFoot.position.z
        );
        this.particleSystem.emitter = this.particleEmitterPos;
      }
    }
  }

  private logShadowCastersCount() {
    if (globalThis.shadowGenerator) {
      const shadowMap = globalThis.shadowGenerator.getShadowMap();
      if (shadowMap && shadowMap.renderList) {
        console.log(`Shadow generator now has ${shadowMap.renderList.length} shadow casters`);
      }
    }
  }

  dispose() {
    this.isDisposed = true;
    this.ikController?.dispose();
    this.ikController = undefined;
    this.look?.dispose();
    this.look = undefined;
    this.headPose?.dispose();
    this.headPose = undefined;
    this.rotation?.dispose();
    this.animation?.dispose();

    if (globalThis.shadowGenerator && this.visualMeshes.length > 0) {
      for (const mesh of this.visualMeshes) {
        globalThis.shadowGenerator.removeShadowCaster(mesh, false);
      }
    }
    this.visualMeshes = [];

    if (this.observer) {
      this.scene.onBeforeRenderObservable.remove(this.observer);
      this.observer = null;
    }

    if (this.particleSystem) {
      this.particleSystem.dispose();
    }

    if (this.instantiatedEntries) {
      this.instantiatedEntries.dispose();
      this.instantiatedEntries = null;
    } else if (this.meshRoot) {
      this.meshRoot.dispose(false, true);
    } else {
      this.scene.getMeshById(this.meshRootId)?.dispose(false, true);
    }
    this.meshRoot = undefined;
  }
}
