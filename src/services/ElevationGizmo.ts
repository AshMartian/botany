import { Color3, Constants, FresnelParameters, Matrix, Mesh, MeshBuilder, Quaternion, StandardMaterial, Vector3, type Scene } from '@babylonjs/core';
import { gripPosition } from './FloodlightGizmo';

const MatrixIdentity = Matrix.Identity();

export type ElevationDirection = -1 | 1;
export interface ElevationAnchor { position: { x: number; y: number; z: number }; height?: number }

/** One screen-sized, depth-independent pair for structures and utility bends. */
export function createElevationGizmo(scene: Scene, project?: (points: Array<{ direction: ElevationDirection; x: number; y: number }>) => void) {
  const tint = new Color3(0.4, 0.91, 1);
  const controls = ([-1, 1] as const).map((direction) => {
    const face = new StandardMaterial('elevation-arrow-' + direction, scene);
    face.disableLighting = true; face.disableDepthWrite = true;
    face.depthFunction = Constants.ALWAYS; face.fogEnabled = false;
    face.emissiveColor = tint.clone(); face.backFaceCulling = false;
    const bubble = face.clone('elevation-bubble-' + direction);
    bubble.alpha = 0.34;
    bubble.opacityFresnelParameters = new FresnelParameters();
    bubble.opacityFresnelParameters.leftColor = Color3.White();
    bubble.opacityFresnelParameters.rightColor = new Color3(0.18, 0.18, 0.18);
    bubble.opacityFresnelParameters.power = 2;
    const orb = MeshBuilder.CreateSphere('elevation-bubble-' + direction, { diameter: 36, segments: 12 }, scene);
    orb.material = bubble;
    const shaft = MeshBuilder.CreateCylinder('elevation-stem', { diameter: 4, height: 11, tessellation: 12 }, scene);
    shaft.position.y = -3;
    const head = MeshBuilder.CreateCylinder('elevation-tip', { diameterTop: 0, diameterBottom: 15, height: 10, tessellation: 16 }, scene);
    head.position.y = 7;
    const arrow = Mesh.MergeMeshes([shaft, head], true)!;
    arrow.name = 'elevation-arrow-' + direction; arrow.material = face;
    arrow.rotationQuaternion = Quaternion.Identity();
    orb.rotationQuaternion = Quaternion.Identity();
    for (const mesh of [orb, arrow]) {
      mesh.renderingGroupId = 3; mesh.isPickable = false;
      mesh.metadata = { worldControl: 'elevation', direction };
      mesh.setEnabled(false);
    }
    return { direction, arrow, orb, face, bubble, hover: 0, scale: 1, velocity: 0, position: Vector3.Zero() };
  });
  let anchor: ElevationAnchor | undefined;
  let hovered: ElevationDirection | undefined;
  let grabbed: ElevationDirection | undefined;
  let enabled = true;
  let screen: Array<{ direction: ElevationDirection; x: number; y: number }> = [];
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const draw = () => {
    const camera = scene.activeCamera;
    const canvas = scene.getEngine().getRenderingCanvas();
    const height = canvas?.clientHeight || window.innerHeight;
    if (!anchor || !camera || !height) {
      controls.forEach(({ arrow, orb }) => { arrow.setEnabled(false); orb.setEnabled(false); });
      screen = []; project?.(screen); return;
    }
    const viewport = camera.viewport.toGlobal(canvas?.clientWidth || innerWidth, height);
    const dt = Math.min(0.04, scene.getEngine().getDeltaTime() / 1000 || 1 / 60);
    screen = [];
    for (const control of controls) {
      const active = hovered === control.direction || grabbed === control.direction;
      const goal = active && enabled ? 1.12 : 1;
      if (reduced) control.scale = goal;
      else {
        control.velocity += ((goal - control.scale) * 150 - control.velocity * 15) * dt;
        control.scale += control.velocity * dt;
      }
      control.hover += ((active && enabled ? 1 : 0) - control.hover) * Math.min(1, dt * 16);
      const color = Color3.Lerp(tint, Color3.White(), control.hover);
      const at = new Vector3(anchor.position.x, anchor.position.y + (control.direction > 0 ? anchor.height ?? 0 : 0), anchor.position.z);
      const depth = Vector3.TransformCoordinates(at, camera.getViewMatrix()).z;
      const units = Math.abs((2 * depth) / (height * camera.getProjectionMatrix().m[5]));
      const grip = gripPosition(camera, at, height, 0, -control.direction * 32);
      control.position.copyFrom(grip);
      const point = Vector3.Project(grip, MatrixIdentity, camera.getTransformationMatrix(), viewport);
      if (Number.isFinite(point.x) && point.z > 0 && point.z < 1)
        screen.push({ direction: control.direction, x: point.x, y: point.y });
      for (const mesh of [control.arrow, control.orb]) {
        mesh.setEnabled(Number.isFinite(point.x) && point.z > 0 && point.z < 1);
        mesh.position.copyFrom(grip); mesh.rotationQuaternion!.copyFrom(camera.absoluteRotation);
        const stretch = grabbed === control.direction && !reduced;
        mesh.scaling.set(units * control.scale * (stretch ? 0.86 : 1), units * control.scale * (stretch ? 1.24 : 1), units * control.scale);
      }
      if (control.direction < 0) control.arrow.rotationQuaternion!.multiplyInPlace(Quaternion.RotationAxis(Vector3.Forward(), Math.PI));
      control.face.emissiveColor.copyFrom(color); control.bubble.emissiveColor.copyFrom(color);
      control.face.alpha = enabled ? 1 : 0.35;
      control.bubble.alpha = enabled ? 0.34 : 0.12;
    }
    project?.(screen);
  };
  const observer = scene.onBeforeRenderObservable.add(draw);
  return {
    update(value: ElevationAnchor | undefined, hover?: ElevationDirection, grab?: ElevationDirection, available = true) {
      anchor = value; hovered = hover; grabbed = grab; enabled = available;
      draw(); return screen;
    },
    dispose() {
      scene.onBeforeRenderObservable.remove(observer);
      controls.forEach(({ arrow, orb, face, bubble }) => { arrow.dispose(); orb.dispose(); face.dispose(); bubble.dispose(); });
    },
  };
}
