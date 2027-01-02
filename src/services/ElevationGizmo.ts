import {
  Color3,
  Constants,
  FresnelParameters,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  StandardMaterial,
  Vector3,
  type Scene,
} from '@babylonjs/core';
import { gripPosition } from './FloodlightGizmo';

const MatrixIdentity = Matrix.Identity();

export type ElevationDirection = -1 | 1;
export interface ElevationAnchor {
  position: { x: number; y: number; z: number };
  height?: number;
}

export interface ControlRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export function clearElevationPoint(
  point: { x: number; y: number },
  view: ControlRect,
  panels: readonly ControlRect[]
) {
  const radius = 26;
  const clamp = (p: typeof point) => ({
    x: Math.max(view.left + radius, Math.min(view.right - radius, p.x)),
    y: Math.max(view.top + radius, Math.min(view.bottom - radius, p.y)),
  });
  const desired = clamp(point);
  const clear = (p: typeof point) =>
    p.x >= view.left + radius &&
    p.x <= view.right - radius &&
    p.y >= view.top + radius &&
    p.y <= view.bottom - radius &&
    panels.every(
      (r) =>
        p.x <= r.left - radius ||
        p.x >= r.right + radius ||
        p.y <= r.top - radius ||
        p.y >= r.bottom + radius
    );
  if (clear(desired)) return desired;
  const choices = [
    desired,
    ...panels.flatMap((r) => [
      clamp({ x: desired.x, y: r.bottom + radius }),
      clamp({ x: desired.x, y: r.top - radius }),
      clamp({ x: r.left - radius, y: desired.y }),
      clamp({ x: r.right + radius, y: desired.y }),
    ]),
  ];
  // Prefer the nearest clear gap, including corners between stacked panels.
  // Axis choices are inserted first, so they retain priority at equal distance.
  const xs = [...new Set([view.left + radius, view.right - radius, ...choices.map((p) => p.x)])];
  const ys = [...new Set([view.top + radius, view.bottom - radius, ...choices.map((p) => p.y)])];
  const candidates = new Map<string, { x: number; y: number }>();
  for (const candidate of [...choices, ...xs.flatMap((x) => ys.map((y) => ({ x, y })))])
    if (clear(candidate)) candidates.set(`${candidate.x}:${candidate.y}`, candidate);
  return [...candidates.values()].sort(
    (a, b) => Math.hypot(a.x - point.x, a.y - point.y) - Math.hypot(b.x - point.x, b.y - point.y)
  )[0];
}

/** One screen-sized, depth-independent pair for structures and utility bends. */
export function createElevationGizmo(
  scene: Scene | undefined,
  project?: (points: Array<{ direction: ElevationDirection; x: number; y: number }>) => void
) {
  if (!scene?.getEngine?.()) {
    return {
      update: () => [] as Array<{ direction: ElevationDirection; x: number; y: number }>,
      dispose: () => {},
    };
  }
  const tint = new Color3(0.4, 0.91, 1);
  const controls = ([-1, 1] as const).map((direction) => {
    const face = new StandardMaterial('elevation-arrow-' + direction, scene);
    face.disableLighting = true;
    face.disableDepthWrite = true;
    face.depthFunction = Constants.ALWAYS;
    face.fogEnabled = false;
    face.emissiveColor = new Color3(0.02, 0.08, 0.14);
    face.transparencyMode = Material.MATERIAL_ALPHABLEND;
    face.backFaceCulling = false;
    const bubble = face.clone('elevation-bubble-' + direction);
    bubble.alpha = 0.34;
    bubble.emissiveFresnelParameters = new FresnelParameters();
    bubble.emissiveFresnelParameters.leftColor = Color3.White();
    bubble.emissiveFresnelParameters.rightColor = new Color3(0.18, 0.18, 0.18);
    bubble.emissiveFresnelParameters.power = 2;
    const orb = MeshBuilder.CreateSphere(
      'elevation-bubble-' + direction,
      { diameter: 36, segments: 12 },
      scene
    );
    orb.material = bubble;
    const shaft = MeshBuilder.CreateCylinder(
      'elevation-stem',
      { diameter: 4, height: 11, tessellation: 12 },
      scene
    );
    shaft.position.y = -3;
    const head = MeshBuilder.CreateCylinder(
      'elevation-tip',
      { diameterTop: 0, diameterBottom: 15, height: 10, tessellation: 16 },
      scene
    );
    head.position.y = 7;
    const arrow = Mesh.MergeMeshes([shaft, head], true)!;
    arrow.name = 'elevation-arrow-' + direction;
    arrow.material = face;
    arrow.alphaIndex = 2;
    orb.alphaIndex = 1;
    arrow.rotationQuaternion = Quaternion.Identity();
    orb.rotationQuaternion = Quaternion.Identity();
    for (const mesh of [orb, arrow]) {
      mesh.renderingGroupId = 3;
      mesh.isPickable = false;
      mesh.metadata = { worldControl: 'elevation', direction };
      mesh.setEnabled(false);
    }
    return {
      direction,
      arrow,
      orb,
      face,
      bubble,
      hover: 0,
      scale: 1,
      velocity: 0,
      position: Vector3.Zero(),
    };
  });
  let anchor: ElevationAnchor | undefined;
  let hovered: ElevationDirection | undefined;
  let grabbed: ElevationDirection | undefined;
  let enabled = true;
  let panels: readonly ControlRect[] = [];
  let screen: Array<{ direction: ElevationDirection; x: number; y: number }> = [];
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const draw = () => {
    const camera = scene.activeCamera;
    const canvas = scene.getEngine().getRenderingCanvas();
    const height = canvas?.clientHeight || window.innerHeight;
    if (!anchor || !camera || !height) {
      controls.forEach(({ arrow, orb }) => {
        arrow.setEnabled(false);
        orb.setEnabled(false);
      });
      screen = [];
      project?.(screen);
      return;
    }
    const viewport = camera.viewport.toGlobal(canvas?.clientWidth || innerWidth, height);
    const dt = Math.min(0.04, scene.getEngine().getDeltaTime() / 1000 || 1 / 60);
    screen = [];
    for (const control of [...controls].reverse()) {
      const active = hovered === control.direction || grabbed === control.direction;
      const goal = active && enabled ? 1.12 : 1;
      if (reduced) control.scale = goal;
      else {
        control.velocity += ((goal - control.scale) * 150 - control.velocity * 15) * dt;
        control.scale += control.velocity * dt;
      }
      control.hover += ((active && enabled ? 1 : 0) - control.hover) * Math.min(1, dt * 16);
      const color = Color3.Lerp(tint, Color3.White(), control.hover);
      const at = new Vector3(
        anchor.position.x,
        anchor.position.y + (control.direction > 0 ? (anchor.height ?? 0) : 0),
        anchor.position.z
      );
      let depth = Vector3.TransformCoordinates(at, camera.getViewMatrix()).z;
      let offset = -control.direction * 32;
      // A tall object's top can pass behind the near plane while its base is
      // still in view. Pin its upper control to the viewport using that base.
      if (control.direction > 0 && depth <= camera.minZ + 0.01) {
        at.set(anchor.position.x, anchor.position.y, anchor.position.z);
        depth = Vector3.TransformCoordinates(at, camera.getViewMatrix()).z;
        const base = Vector3.Project(
          at,
          MatrixIdentity,
          camera.getTransformationMatrix(),
          viewport
        );
        offset = viewport.y + 26 - base.y;
      }
      const units = Math.abs((2 * depth) / (height * camera.getProjectionMatrix().m[5]));
      const grip = gripPosition(camera, at, height, 0, offset);
      control.position.copyFrom(grip);
      let point = Vector3.Project(grip, MatrixIdentity, camera.getTransformationMatrix(), viewport);
      const visible = Number.isFinite(point.x) && point.z > 0 && point.z < 1;
      const safe = visible
        ? clearElevationPoint(
            point,
            {
              left: viewport.x,
              right: viewport.x + viewport.width,
              top: viewport.y,
              bottom: viewport.y + viewport.height,
            },
            [
              ...panels,
              ...screen.map((p) => ({
                left: p.x - 22,
                right: p.x + 22,
                top: p.y - 22,
                bottom: p.y + 22,
              })),
            ]
          )
        : undefined;
      if (safe) {
        grip.copyFrom(gripPosition(camera, grip, height, safe.x - point.x, safe.y - point.y));
        point = Vector3.Project(grip, MatrixIdentity, camera.getTransformationMatrix(), viewport);
      }
      if (safe) screen.push({ direction: control.direction, x: point.x, y: point.y });
      for (const mesh of [control.arrow, control.orb]) {
        mesh.setEnabled(!!safe);
        mesh.position.copyFrom(grip);
        mesh.rotationQuaternion!.copyFrom(camera.absoluteRotation);
        const stretch = grabbed === control.direction && !reduced;
        mesh.scaling.set(
          units * control.scale * (stretch ? 0.86 : 1),
          units * control.scale * (stretch ? 1.24 : 1),
          units * control.scale
        );
      }
      if (control.direction < 0)
        control.arrow.rotationQuaternion!.multiplyInPlace(
          Quaternion.RotationAxis(Vector3.Forward(), Math.PI)
        );
      control.face.emissiveColor.copyFrom(
        Color3.Lerp(new Color3(0.02, 0.08, 0.14), Color3.White(), control.hover)
      );
      control.bubble.emissiveColor.copyFrom(color);
      control.face.alpha = enabled ? 1 : 0.35;
      control.bubble.alpha = enabled ? 0.34 : 0.12;
    }
    project?.(screen);
  };
  const observer = scene.onBeforeRenderObservable.add(draw);
  return {
    update(
      value: ElevationAnchor | undefined,
      hover?: ElevationDirection,
      grab?: ElevationDirection,
      available = true,
      exclusions: readonly ControlRect[] = []
    ) {
      anchor = value;
      hovered = hover;
      grabbed = grab;
      enabled = available;
      panels = exclusions;
      draw();
      return screen;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      controls.forEach(({ arrow, orb, face, bubble }) => {
        arrow.dispose();
        orb.dispose();
        face.dispose();
        bubble.dispose();
      });
    },
  };
}
