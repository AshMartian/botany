import {
  Color3,
  Mesh,
  Quaternion,
  StandardMaterial,
  Vector3,
  VertexData,
  type Scene,
  type TransformNode,
} from '@babylonjs/core';
import { waypointBearing, type MapPoint } from '@/models/navigation/AtlasCoordinates';
import { useAppStore } from '@/stores/appStore';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import WorldManager from '@/models/terrain/WorldManager';

type Point = [number, number, number];
const ink = '#102635',
  amber = '#ffa52d',
  gold = '#ffda58',
  light = '#fff9c5';

// Each strip joins matching profiles. Vertex colours give the bevels a
// stable contrast at night without adding lights or a fullscreen glow pass.
function shape(scene: Scene, name: string, translucent = false) {
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  function loop(points: Point[], color: string, alpha = 1) {
    const rgb = Color3.FromHexString(color);
    return points.map(([x, y, z]) => {
      const index = vertices.length / 3;
      vertices.push(x, y, z);
      colors.push(rgb.r, rgb.g, rgb.b, alpha);
      return index;
    });
  }
  function join(a: number[], b: number[]) {
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      indices.push(a[i], a[j], b[j], a[i], b[j], b[i]);
    }
  }
  function triangle(points: [Point, Point, Point], color: string) {
    indices.push(...loop(points, color));
  }
  function build() {
    const mesh = new Mesh(name, scene);
    const data = new VertexData();
    data.positions = vertices;
    data.colors = colors;
    data.indices = indices;
    data.applyToMesh(mesh);
    mesh.isPickable = false;
    mesh.metadata = { presentationOnly: true };
    mesh.hasVertexAlpha = translucent;
    const material = new StandardMaterial(name, scene);
    material.backFaceCulling = false;
    material.disableLighting = true;
    material.emissiveColor = Color3.White();
    material.fogEnabled = false;
    material.disableDepthWrite = translucent;
    mesh.material = material;
    return mesh;
  }
  return { loop, join, triangle, build };
}

function compass(scene: Scene) {
  const { loop, join, triangle, build } = shape(scene, 'waypoint-arrow');
  const profile = (r: number, z: number): Point[] => [
    [0, 0.61 * r, z],
    [0.43 * r, -0.45 * r, z],
    [0, -0.24 * r, z],
    [-0.43 * r, -0.45 * r, z],
  ];
  const base = loop(profile(1, 0), ink);
  const lip = loop(profile(0.99, -0.065), ink);
  const edge = loop(profile(0.76, -0.075), ink);
  const [tip, right, tail, left] = profile(0.76, -0.075);
  join(base, lip);
  join(lip, edge);
  // Two facets and a raised spine remain legible against bright sand.
  const ridge: Point = [0, -0.14, -0.23];
  triangle([tip, right, ridge], amber);
  triangle([right, tail, ridge], '#ef7920');
  triangle([tip, left, ridge], light);
  triangle([left, tail, ridge], gold);
  return build();
}

function circle(r: number, z: number, ground = false): Point[] {
  return Array.from({ length: 48 }, (_, i) => {
    const t = (i * Math.PI) / 24,
      x = r * Math.sin(t),
      y = r * Math.cos(t);
    return ground ? [x, z, y] : [x, y, z];
  });
}

function destination(scene: Scene) {
  const { loop, join, build } = shape(scene, 'waypoint-pin');
  const outline = (r: number, z: number) =>
    circle(r, z).map(([x, y]): Point => [x, y < 0 ? y - 0.83 * r * Math.pow(-y / r, 7) : y, z]);
  const rim = loop(outline(0.37, 0), ink);
  const near = loop(outline(0.37, -0.07), ink);
  const edge = loop(outline(0.327, -0.08), amber);
  const face = loop(outline(0.29, -0.11), light);
  const hole = loop(circle(0.184, -0.11), gold);
  const inset = loop(circle(0.164, -0.09), ink);
  const dot = loop(circle(0.08, -0.09), ink);
  join(rim, near);
  join(near, edge);
  join(edge, face);
  join(face, hole);
  join(hole, inset);
  join(inset, dot);
  join(loop(circle(0.08, -0.091), light), loop(circle(0, -0.115), light));
  const pin = build();
  const halo = shape(scene, 'waypoint-halo', true);
  halo.join(halo.loop(circle(0.31, 0.005), gold, 0.64), halo.loop(circle(0.83, 0.005), amber, 0));
  halo.build().parent = pin;
  return pin;
}

function landing(scene: Scene) {
  const { loop, join, build } = shape(scene, 'waypoint-landing', true);
  const ring = (r: number, y: number, a: number) => loop(circle(r, y, true), gold, a);
  join(ring(0.15, 0, 0), ring(0.28, 0, 0.38));
  join(ring(0.28, 0, 0.95), ring(0.312, 0, 0.95));
  join(ring(0.312, 0, 0.38), ring(0.43, 0, 0));
  join(ring(0.052, 0, 0.62), ring(0.009, 1, 0.18));
  return build();
}

export function waypointGuide(scene: Scene, target: MapPoint, siteId?: string) {
  const arrow = compass(scene),
    pin = destination(scene),
    base = landing(scene);
  const shared = SharedPlayerState.getInstance();
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let structure: TransformNode | null = null;
  let roof = 0,
    phase = 0,
    nextProbe = 0;
  const up = new Vector3(),
    forward = new Vector3(),
    pivot = new Vector3(),
    viewHead = new Vector3(),
    viewPin = new Vector3();
  const tilt = new Quaternion(),
    turn = new Quaternion();
  const arrowRotation = Quaternion.Identity(),
    pinRotation = Quaternion.Identity();
  arrow.rotationQuaternion = arrowRotation;
  pin.rotationQuaternion = pinRotation;
  const render = scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera,
      foot = shared.findPlayerMesh();
    if (
      useAppStore().cinematicActive ||
      !camera ||
      !foot ||
      foot.isDisposed() ||
      foot.getScene() !== scene
    ) {
      arrow.setEnabled(false);
      pin.setEnabled(false);
      base.setEnabled(false);
      return;
    }
    const engine = scene.getEngine();
    if (!reduced?.matches) phase += Math.min(engine.getDeltaTime(), 80) * 0.0025;
    const global = WorldManager.toVirtual(foot.position);
    const now = performance.now();
    if (siteId && (!structure || structure.isDisposed()) && now >= nextProbe) {
      nextProbe = now + 500;
      structure = scene.getTransformNodeByName('placed_' + siteId + '_root');
      if (structure) {
        const floor = structure.getAbsolutePosition().y;
        roof = 0;
        for (const mesh of structure.getChildMeshes()) {
          if (!mesh.isVisible || mesh.metadata?.machineSignal || !mesh.getTotalVertices()) continue;
          mesh.computeWorldMatrix(true);
          const top = mesh.getBoundingInfo().boundingBox.maximumWorld.y;
          if (Number.isFinite(top)) roof = Math.max(roof, top - floor);
        }
      }
    }
    const anchor =
      structure?.isEnabled() && !structure.isDisposed() ? structure.getAbsolutePosition() : null;
    const goal = anchor ? WorldManager.toVirtual(anchor) : target;
    camera.getDirectionToRef(Vector3.LeftHandedForwardReadOnly, forward);
    camera.getDirectionToRef(Vector3.UpReadOnly, up);
    const bearing = waypointBearing(global, goal, forward);
    const yaw = Math.atan2(forward.x, forward.z);
    const pitch = -Math.asin(Math.min(1, Math.max(-1, forward.y)));
    const span = 2 * Math.tan(camera.fov / 2);
    // Resolve the nearest equivalent longitude, including after a rebase.
    const azimuth = yaw + bearing.radians;
    const x = anchor?.x ?? foot.position.x + Math.sin(azimuth) * bearing.distance;
    const z = anchor?.z ?? foot.position.z + Math.cos(azimuth) * bearing.distance;
    const ground = anchor ? anchor.y + roof : window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
    const loaded =
      ground !== undefined && Number.isFinite(ground) && bearing.distance < camera.maxZ;
    pin.setEnabled(loaded);
    base.setEnabled(loaded);
    Quaternion.RotationYawPitchRollToRef(yaw, pitch, 0, tilt);
    if (loaded && ground !== undefined) {
      base.position.set(x, ground + 0.06, z);
      const size = Math.max(
        0.36,
        Math.min(6, Vector3.Distance(camera.globalPosition, base.position) * span * 0.068)
      );
      const rise = (anchor ? 0.36 : 1.06) + size * (0.93 + 0.085 * Math.sin(phase));
      base.scaling.set(
        Math.min(1.6, 0.68 + size * 0.4),
        rise - size * 0.63,
        Math.min(1.6, 0.68 + size * 0.4)
      );
      pin.position.set(x, base.position.y + rise, z);
      pin.scaling.setAll(size);
      Quaternion.RotationYawPitchRollToRef(
        0.18 * Math.sin(phase * 0.7),
        0,
        0.05 * Math.sin(phase * 0.8),
        turn
      );
      tilt.multiplyToRef(turn, pinRotation);
    }
    // The player collider ends at the helmet. Lift along camera up so steep views
    // don't superimpose the pointer on the player's back.
    pivot.copyFrom(foot.position);
    pivot.y += foot.ellipsoid.y;
    Vector3.TransformCoordinatesToRef(pivot, camera.getViewMatrix(), viewHead);
    arrow.setEnabled(bearing.distance >= 1.9 && viewHead.z > camera.minZ);
    if (arrow.isEnabled()) {
      const size = viewHead.z * span * 0.063;
      arrow.scaling.setAll(size);
      const rise = Math.min(size * 0.51, viewHead.z * span * 0.43 - viewHead.y);
      up.scaleToRef(rise, arrow.position);
      arrow.position.addInPlace(pivot);
      // Perspective divides by depth. Compare the two projected centers so
      // a marker ahead but below the helmet actually points the arrow down.
      // A point behind the camera would project backwards, so keep its bearing.
      let angle = bearing.radians;
      if (loaded) {
        Vector3.TransformCoordinatesToRef(pin.position, camera.getViewMatrix(), viewPin);
        if (viewPin.z > camera.minZ) {
          const dx = viewPin.x / viewPin.z - viewHead.x / viewHead.z;
          const dy = viewPin.y / viewPin.z - (viewHead.y + rise) / viewHead.z;
          angle = Math.atan2(dx, dy);
          // Let the pin take over when the two markers coincide.
          if (Math.hypot(dx, dy) < span * 0.05) arrow.setEnabled(false);
        }
      }
      Quaternion.RotationYawPitchRollToRef(0, 0, -angle, turn);
      tilt.multiplyToRef(turn, arrowRotation);
    }
  });
  return () => {
    scene.onBeforeRenderObservable.remove(render);
    for (const mesh of [arrow, pin, base]) mesh.dispose(false, true);
  };
}
