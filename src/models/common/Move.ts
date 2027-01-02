import {
  Mesh,
  Vector3,
  Scene,
  AbstractMesh,
  Nullable,
  Observer,
  PickingInfo,
  Scalar,
} from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { jets } from '@/models/inventory/Equipment';
import Collisions from '../mehanics/Collisions';
import { Helpers } from '@/models/Helpers';
import RayCastFootOne from '@/models/common/rayCast/RayCastFootOne';
import RayCastFootTwo from '@/models/common/rayCast/RayCastFootTwo';
import RayCastFootThree from '@/models/common/rayCast/RayCastFootThree';
import RayCastFootFour from '@/models/common/rayCast/RayCastFootFour';
import { usePlayerStore, Player, Forward } from '@/stores/playerStore';
import { useSettingsStore, Settings } from '@/stores/settingsStore';
import { useAppStore } from '@/stores/appStore';
import Jump from '@/models/common/Jump';
import Rotation from '@/models/common/Rotation';
import RayCastFoot from '@/models/common/rayCast/RayCastFoot';

export default class Move {
  meshFoot: Mesh;
  scene: Scene;
  footIsCollision: AbstractMesh | boolean;
  modelCollisions: Collisions;
  oldForward: Forward;
  isFlying: boolean;
  isFlyingTimeOutId: number;
  playerId: string;
  observerBefore?: Nullable<Observer<Scene>>;
  pointGrounded: PickingInfo | null;
  nextStep: Vector3;
  settings: Settings;
  speed: number;
  speedType: string;
  speedGravity: number;
  rayCastFoot: Array<RayCastFoot>;
  player: Player;
  lastPositionMobilePlatform: null | Vector3;
  store: ReturnType<typeof usePlayerStore>;
  appStore: ReturnType<typeof useAppStore>;
  private jumpController: Jump;
  private rotationController: Rotation;
  private disposed = false;
  private frameRatio = 1;
  private stairSupport: AbstractMesh | null = null;

  constructor(playerId: string) {
    this.scene = globalThis.scene;
    this.meshFoot = this.scene.getMeshById('playerFoot_' + playerId) as Mesh;
    this.modelCollisions = globalThis.collisions;

    this.isFlying = true;
    this.playerId = playerId;

    const settingsStore = useSettingsStore();
    this.store = usePlayerStore();
    this.appStore = useAppStore();

    this.settings = settingsStore.getSettings;
    this.speed = 0;
    this.speedType = 'Idle';
    this.speedGravity = this.settings.gravityMin;
    this.player = this.store.getPlayer(playerId)!;

    this.footIsCollision = false;
    this.pointGrounded = null;
    this.nextStep = Vector3.Zero();
    this.isFlyingTimeOutId = 0;
    this.lastPositionMobilePlatform = null;

    this.oldForward = {
      left: false,
      right: false,
      front: false,
      back: false,
      isMoving: false,
      sprint: false,
    };

    this.rayCastFoot = [];
    this.rayCastFoot.push(new RayCastFootOne(this.meshFoot));
    this.rayCastFoot.push(new RayCastFootTwo(this.meshFoot));
    this.rayCastFoot.push(new RayCastFootThree(this.meshFoot));
    this.rayCastFoot.push(new RayCastFootFour(this.meshFoot));

    this.jumpController = new Jump(this.playerId);
    this.rotationController = new Rotation(this.playerId);

    this.observerBefore = this.scene.onBeforeAnimationsObservable.add(() => {
      this.beforeRender();
    });
  }

  private move() {
    const forward = this.player.move.forward;
    this.changeSpeed();

    if (!forward.isMoving) {
      return null;
    }

    if (this.speed) {
      const speed = this.speed * this.frameRatio;

      if (forward.front) {
        this.nextStep.z = speed;
      }

      if (forward.back) {
        this.nextStep.z = -speed;
      }

      if (forward.left) {
        this.nextStep.x = -speed;
      }

      if (forward.right) {
        this.nextStep.x = speed;
      }
    }
  }

  private gravity() {
    const gear = this.playerId === this.store.selfPlayerId ? useInventoryStore() : null;
    const dt = Math.min(0.1, this.frameRatio / 60);
    const back = gear?.loadout.back?.id;
    const pack = jets(back);
    if (gear) {
      const falling =
        !this.pointGrounded && !this.player.move.jumpRunning && !this.player.move.rollSpeed;
      gear.gliding = falling && back === 'glide_wings' && this.speedGravity >= 0.04;
      gear.hovering = !!(falling && pack && this.player.move.jump && gear.fuel > 0);
      if (gear.hovering && pack) {
        gear.fuel = Math.max(0, gear.fuel - dt / pack.seconds);
        this.speedGravity = 0;
        this.store.setSpeedGravity(this.playerId, 0);
        return;
      }
      if (this.pointGrounded && !this.player.move.jumpRunning && gear.fuel < 1)
        gear.fuel = Math.min(1, gear.fuel + dt / 10);
    }
    if (this.player.move.jumpRunning) {
      this.speedGravity = this.settings.gravityMin;
      this.store.setSpeedGravity(this.playerId, 0);
      return;
    }

    if (this.pointGrounded) {
      this.speedGravity = this.settings.gravityMin;
      const ray = this.pointGrounded.ray;

      if (ray) {
        const nextY = Helpers.numberFixed(ray.length - this.pointGrounded.distance - 0.03, 5);

        if (Helpers.numberFixed(nextY, 5) !== Helpers.numberFixed(this.nextStep.y, 5)) {
          this.nextStep.y = nextY;
        }
      }
    }

    if (!this.pointGrounded) {
      const gravityMax = gear?.gliding ? 3 / 60 : this.settings.gravityMax;
      const gravityMin = this.settings.gravityMin;
      const acceleration = this.settings.accelerationGravity * this.frameRatio;

      this.speedGravity = Scalar.Clamp(this.speedGravity + acceleration, gravityMin, gravityMax);

      // Preserve the last downward speed through contact. The grounded branch
      // resets the integrator before the animation controller reads it.
      this.store.setSpeedGravity(this.playerId, this.speedGravity);
      this.nextStep.y = Helpers.numberFixed(-(this.speedGravity * this.frameRatio), 5);
    }
  }

  private setIsFlying(nearStair: boolean) {
    const oldIsFlying = this.isFlying;
    let support: PickingInfo | null = null;
    for (const rayCast of this.rayCastFoot) {
      const point = rayCast.cast((mesh: AbstractMesh) => {
        return mesh.checkCollisions && mesh.isEnabled();
      });

      if (!point) continue;
      // At a sloped ramp lip, the first (-X) ray can hit well below the
      // uphill side of the ellipsoid. A ledge more than one foot radius
      // above the standing target isn't a reachable step.
      if (nearStair && rayCast.rayCastLength - 0.03 - point.distance > this.meshFoot.ellipsoid.x)
        continue;
      if (!support || point.distance < support.distance) support = point;
      if (!nearStair) break;
    }
    this.pointGrounded = support;

    const newIsFlying = this.pointGrounded === null;

    if (oldIsFlying !== newIsFlying) {
      this.isFlying = newIsFlying;
      this.store.setIsFlying(this.playerId, newIsFlying);
    }
  }

  private setNewPosition(nextStep: Vector3) {
    if (nextStep.x || nextStep.y || nextStep.z) {
      const matrix = this.meshFoot.getWorldMatrix();
      const vector = Vector3.TransformNormal(nextStep, matrix);
      this.meshFoot.moveWithCollisions(vector);
    }
  }

  private changeSpeed() {
    const forward = this.player.move.forward;

    if (!forward.left && !forward.right && this.oldForward.front != forward.front) {
      this.speed = 0;
    }

    if (!forward.left && !forward.right && this.oldForward.back != forward.back) {
      this.speed = 0;
    }

    if (!forward.front && !forward.back && this.oldForward.left != forward.left) {
      this.speed = 0;
    }

    if (!forward.front && !forward.back && this.oldForward.right != forward.right) {
      this.speed = 0;
    }

    let speed = 0;
    const speedRun = this.settings.speed;
    const speedSprint = this.settings.speedSprint;
    let speedType = 'Idle';

    if (this.player.move.forward.isMoving) {
      // Speeds are metres per nominal 60 Hz tick. Match the planted boot
      // speed of the bundled walk cycle while retaining normal run/sprint.
      speed = forward.sprint ? speedSprint : forward.walk ? 1.25 / 60 : speedRun;
    }

    const acceleration = this.settings.acceleration * this.frameRatio;

    if (this.speed < speed) {
      this.speed = Scalar.Clamp(this.speed + acceleration, 0, speed);
    }

    if (this.speed > speed) {
      this.speed = Scalar.Clamp(this.speed - acceleration, 0, speed);
    }

    if (this.speed) {
      speedType = this.speed * 60 < 2 ? 'Walk' : 'Run';

      if (this.speed >= speedSprint) {
        speedType = 'Sprint';
      }
    }

    if (this.speedType != speedType) {
      this.speedType = speedType;
      this.store.setSpeedType(this.playerId, speedType);
    }

    if (this.player.move.speed != this.speed) {
      this.store.setSpeed(this.playerId, this.speed);
    }

    this.oldForward = { ...forward };
  }

  private mobilePlatform() {
    if (this.pointGrounded && Helpers.hasTag(this.pointGrounded.pickedMesh as Mesh, 'mobile')) {
      const mobilePlatform = this.pointGrounded.pickedMesh;

      if (mobilePlatform) {
        if (this.lastPositionMobilePlatform) {
          const deltaPosition = mobilePlatform.position.subtract(this.lastPositionMobilePlatform);

          this.meshFoot.position.addInPlace(deltaPosition);
        }

        this.lastPositionMobilePlatform = mobilePlatform.position.clone();
      }
    } else {
      this.lastPositionMobilePlatform = null;
    }
  }

  private beforeRender() {
    // Do not apply gravity or movement until terrain is loaded and player is placed on ground
    if (
      !this.appStore.isPlayerSpawned ||
      this.appStore.isWorldLoading ||
      this.appStore.cinematicActive
    ) {
      return;
    }

    // A slow rendered frame can traverse the ramp's support margin in one
    // sweep and embed the ellipsoid. Re-probe between nominal physics steps
    // near deployed stairs; all displacement still goes through collisions.
    const requested = globalThis.average;
    const point = this.meshFoot.position;
    if (!this.stairSupport || this.stairSupport.isDisposed())
      this.stairSupport = this.scene.getMeshByName('pioneer-walkable-stair');
    const mesh = this.stairSupport;
    let nearStair = false;
    if (mesh?.isEnabled() && mesh.checkCollisions) {
      mesh.computeWorldMatrix();
      const b = mesh.getBoundingInfo().boundingBox;
      // Include the z=9 disembarkation point and foot radius beyond the
      // z=6.8 lip in every landing orientation.
      const margin = 9 - 6.8 + this.meshFoot.ellipsoid.z;
      nearStair =
        point.x > b.minimumWorld.x - margin &&
        point.x < b.maximumWorld.x + margin &&
        point.z > b.minimumWorld.z - margin &&
        point.z < b.maximumWorld.z + margin &&
        point.y > b.minimumWorld.y - 1 &&
        point.y < b.maximumWorld.y + 2;
    }
    const steps = nearStair ? Math.max(1, Math.ceil(requested)) : 1;
    this.frameRatio = requested / steps;
    try {
      for (let i = 0; i < steps; i++) {
        if (nearStair) this.meshFoot.computeWorldMatrix(true);
        this.nextStep = Vector3.Zero();
        this.setIsFlying(nearStair);
        this.mobilePlatform();
        this.gravity();
        this.move();
        this.setNewPosition(this.nextStep);
      }
    } finally {
      this.frameRatio = requested;
    }
    const roll = this.player.move.rollSpeed;
    if (
      roll &&
      !this.isFlying &&
      !this.player.move.jumpRunning &&
      !this.player.move.forward.isMoving
    ) {
      // Give a stationary hard landing some travel using the normal collider.
      // Steering always wins. Never push a resting player over a second ledge.
      const yaw =
        this.scene.getMeshById('characterBody_' + this.playerId)?.rotation.y ??
        this.meshFoot.rotation.y;
      const dx = Math.sin(yaw),
        dz = Math.cos(yaw);
      const { x, z } = this.meshFoot.position;
      const terrain = window.terrainManager;
      const floor = terrain?.sampleHeightAtEngine(x, z);
      const ahead = terrain?.sampleHeightAtEngine(x + 0.7 * dx, z + 0.7 * dz);
      if (floor && ahead && Math.abs(floor.y - ahead.y) < 0.32) {
        const travel = roll * Math.min(0.05, this.scene.getEngine().getDeltaTime() / 1000);
        this.meshFoot.moveWithCollisions(new Vector3(dx * travel, 0, dz * travel));
      }
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.observerBefore) {
      this.scene.onBeforeAnimationsObservable.remove(this.observerBefore);
      this.observerBefore = null;
    }
    if (this.playerId === this.store.selfPlayerId) {
      const gear = useInventoryStore();
      gear.gliding = gear.hovering = false;
    }
    this.jumpController.dispose();
    this.rotationController.dispose();
  }
}
