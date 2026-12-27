import { AbstractMesh, Mesh, Nullable, Observer, Scene, Vector3 } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { jets } from '@/models/inventory/Equipment';
import { usePlayerStore, Forward, Player } from '@/stores/playerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { Helpers } from '@/models/Helpers';
import RayCastHead from '@/models/common/rayCast/RayCastHead';

export default class Jump {
  meshFoot: Mesh;
  meshHead: Mesh;
  player: Player;
  observerBefore?: Nullable<Observer<Scene>>;
  lastForward: Forward;
  jumpRunning: boolean;
  inertiaRunning: boolean;
  startHeight: number;
  height: number;
  speedRatio: number;
  nextStep: Vector3;
  rayCast: RayCastHead;
  lastJumpTime: number;
  playerStore = usePlayerStore();
  settingsStore = useSettingsStore();
  private risePhase = 0;
  private scene: Scene;
  private releases: (() => void)[] = [];
  private disposed = false;

  constructor(playerId: string) {
    this.scene = globalThis.scene;
    this.meshFoot = globalThis.scene.getMeshById('playerFoot_' + playerId) as Mesh;
    this.meshHead = globalThis.scene.getMeshById('playerHead_' + playerId) as Mesh;
    this.player = this.playerStore.getPlayer(playerId)!;
    this.lastForward = { ...this.player.move.forward };
    this.jumpRunning = false;
    this.inertiaRunning = false;
    this.startHeight = 0;
    this.height = 0;
    this.speedRatio = 0.2;
    this.nextStep = Vector3.Zero();
    this.rayCast = new RayCastHead(this.meshFoot);
    this.lastJumpTime = 0;

    this.subscribe();

    this.observerBefore = this.scene.onAfterRenderObservable.add(() => {
      this.beforeRender();
    });
  }

  subscribe() {
    this.releases.push(
      this.playerStore.subscribe(this.player.id, (type: string, value: boolean) => {
        const currentTime = new Date().getTime();

        if (type === 'jump' && value) {
          if (
            !this.player.move.isFlying &&
            !this.jumpRunning &&
            currentTime - this.lastJumpTime > 400
          ) {
            this.lastJumpTime = currentTime;
            let jumpHeight = this.settingsStore.getSettings.jumpHeight;

            if (this.player.points) {
              jumpHeight = this.settingsStore.getSettings.jumpHeightSprint;
            }

            this.playerStore.setJumpStart(this.player.id);
            const gear = useInventoryStore();
            const pack = jets(gear.loadout.back?.id);
            // Reserve a tenth of a tank at takeoff. A depleted pack still
            // permits the standard jump, even while the button is held.
            if (pack && gear.fuel >= 0.1 && this.player.id === this.playerStore.selfPlayerId) {
              gear.fuel -= 0.1;
              jumpHeight *= pack.boost;
            }
            this.jumpEnable(jumpHeight);
          }
        }
      })
    );
    this.releases.push(
      this.playerStore.subscribe(this.player.id, (type: string, value: boolean) => {
        if (type === 'isFlying' && value === false) {
          this.inertiaRunning = false;
          this.jumpRunning = false;
          this.playerStore.setJumpRunning(this.player.id, false);
        }
      })
    );
  }

  jumpEnable(height: number, speedRatio = 1) {
    if (this.player.move.isFlying || this.jumpRunning) {
      return;
    }

    this.risePhase = 0;
    this.startHeight = this.meshFoot.position.y;
    this.jumpRunning = true;

    // Add player's movement speed to jump height for momentum preservation
    const speedMove = this.player.move.speed;
    this.height = height + speedMove;

    // Apply custom speed ratio for jump pads or other boosters
    this.speedRatio = speedRatio;

    // Store the movement state at jump initiation for air control
    this.lastForward = { ...this.player.move.forward };
    this.inertiaRunning = true;

    // Update global state
    this.playerStore.setJumpRunning(this.player.id, true);
  }

  private jumpRun() {
    if (this.jumpRunning) {
      // Advance a finite arc in nominal 60 Hz ticks. Tiny final steps can
      // fall below the collider's movement tolerance, so end by phase.
      if (this.risePhase >= 1) {
        this.jumpRunning = false;
        this.playerStore.setJumpRunning(this.player.id, false);
      } else {
        this.risePhase = Math.min(1, this.risePhase + (average * this.speedRatio) / 34);
        const height = this.height * (1 - (1 - this.risePhase) ** 2);
        this.nextStep.y = Math.max(
          0,
          Math.min(0.4 * Math.min(3, average), this.startHeight + height - this.meshFoot.position.y)
        );
      }
    }
  }

  private inertiaRun() {
    // Calculate base inertia speed from jump height
    let speed = this.height / 80;

    // Apply engine delta time for consistent movement
    speed = Helpers.numberFixed(speed * average, 5);

    // Apply directional inertia with custom multipliers for air control
    if (this.lastForward.front) {
      this.nextStep.z = speed * 0.95; // Slightly reduced forward momentum
    }

    if (this.lastForward.back) {
      this.nextStep.z = -speed * 0.8; // More reduced backward momentum
    }

    if (this.lastForward.left) {
      this.nextStep.x = -speed * 0.9; // Balanced lateral movement
    }

    if (this.lastForward.right) {
      this.nextStep.x = speed * 0.9; // Balanced lateral movement
    }
  }

  private setNewPosition() {
    if (this.nextStep.x || this.nextStep.y || this.nextStep.z) {
      const matrix = this.meshFoot.getWorldMatrix();
      const vector = Vector3.TransformNormal(this.nextStep, matrix);
      this.meshFoot.moveWithCollisions(vector);
    }
  }

  private checkHeadRay() {
    // Cast a ray upward to detect ceiling collisions
    const point = this.rayCast.cast((mesh: AbstractMesh) => {
      // Only consider enabled meshes with collision enabled
      return mesh.checkCollisions && mesh.isEnabled();
    });

    if (point) {
      // Ceiling hit detected - abort jump immediately
      this.jumpRunning = false;
      this.playerStore.setJumpRunning(this.player.id, false);

      // Apply a small downward force to prevent sticking
      this.nextStep.y = -0.01;
    }
  }

  private beforeRender() {
    if (this.jumpRunning || this.inertiaRunning) {
      this.nextStep = Vector3.Zero();

      if (this.jumpRunning) {
        this.jumpRun();
      }

      if (this.inertiaRunning && this.player.move.isFlying) {
        this.inertiaRun();
      }

      this.setNewPosition();

      this.checkHeadRay();
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.observerBefore) {
      this.scene.onAfterRenderObservable.remove(this.observerBefore);
      this.observerBefore = null;
    }
    this.releases.forEach((release) => release());
    this.releases = [];
    this.jumpRunning = false;
    this.inertiaRunning = false;
    this.playerStore.setJumpRunning(this.player.id, false);
  }
}
