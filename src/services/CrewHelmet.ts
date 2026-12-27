import {
  AssetContainer,
  FresnelParameters,
  Mesh,
  Color3,
  MeshBuilder,
  StandardMaterial,
  PBRMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { coatedMetal } from '@/models/scene/SurfaceMaterials';

export function headJoint(source: Pick<AssetContainer, 'skeletons'>) {
  return source.skeletons
    .flatMap((s) => s.bones)
    .find((b) => /(^|[:/ _]|mixamorig)head$/i.test(b.name))
    ?.getTransformNode();
}

// Use world units. Imported skeletons may be in centimetres and nested below a scale conversion.
export function fitHelmet(
  root: TransformNode,
  head: TransformNode,
  large: boolean,
  signal?: string,
  eclipse = false
) {
  const scene = root.getScene();
  if (large)
    for (const m of root.getChildMeshes()) if (m.name.includes('headphones')) m.isVisible = false;
  const shell = new TransformNode(root.name + ' EVA', scene);
  shell.parent = root;
  const slim = !!signal;
  const radius = large ? 0.268 : 0.195;
  if (slim) shell.scaling.set(0.76, 0.94, 0.92);
  const glass = new StandardMaterial('Pressure glass', scene);
  glass.diffuseColor = Color3.FromHexString('#78dbff');
  glass.specularColor = Color3.White();
  glass.specularPower = 96;
  glass.alpha = 0.18;
  const alloy = coatedMetal(scene, 'EVA seal', '#cbdce3');
  const gasket = coatedMetal(scene, 'Visor gasket', '#162432');
  gasket.metallic = 0.04;
  gasket.roughness = 0.72;
  const amber = new StandardMaterial('EVA marker', scene);
  amber.diffuseColor = Color3.FromHexString(signal || '#f0782d');
  amber.emissiveColor = amber.diffuseColor.scale(0.5);
  const collar = MeshBuilder.CreateCylinder(
    'Neck guard',
    {
      diameterTop: radius * 1.46,
      diameterBottom: radius * 0.94,
      height: radius * 0.24,
      tessellation: 40,
    },
    scene
  );
  collar.parent = shell;
  collar.position.y = -radius * 0.81;
  collar.material = gasket;
  if (eclipse) eclipseHelmet(shell, glass, alloy, gasket, amber);
  else {
    const visor = MeshBuilder.CreateSphere(
      root.name + ' visor',
      { diameter: 2 * radius, segments: 20 },
      scene
    );
    visor.material = glass;
    visor.parent = shell;
    for (const side of [-1, 1]) {
      const port = MeshBuilder.CreateCylinder(
        'Comms',
        { diameter: slim ? 0.085 : 0.107, height: slim ? 0.022 : 0.042 },
        scene
      );
      port.rotation.z = Math.PI / 2;
      port.position.x = side * radius;
      port.parent = shell;
      port.material = alloy;
      for (const [diameter, offset, material] of [
        [0.087, 0.024, gasket],
        [0.055, 0.03, amber],
        [0.032, 0.036, gasket],
      ] as const) {
        const hub = MeshBuilder.CreateCylinder('Receiver', { diameter, height: 0.01 }, scene);
        hub.parent = shell;
        hub.rotation.z = Math.PI / 2;
        hub.position.x = side * (radius + offset * (slim ? 0.55 : 1));
        hub.material = material;
      }
      const arc = Array.from({ length: 25 }, (_, i) => {
        const a = (i - 12) * 0.071;
        return new Vector3(side * radius * Math.cos(a), radius * Math.sin(a), 0);
      });
      const brace = MeshBuilder.CreateTube(
        'Comms rail',
        { path: arc, radius: slim ? 0.008 : 0.016, tessellation: 8 },
        scene
      );
      brace.parent = shell;
      brace.material = gasket;
      const line = MeshBuilder.CreateTorus(
        'Pressure trim',
        { diameter: radius * 1.52, thickness: slim ? 0.005 : 0.012 },
        scene
      );
      line.parent = shell;
      line.material = side > 0 ? gasket : amber;
      line.position.y = side * radius * 0.64;
      const seal = MeshBuilder.CreateTorus(
        'Pressure seal',
        { diameter: radius * 1.44, thickness: slim ? 0.013 : 0.026 },
        scene
      );
      seal.parent = shell;
      seal.material = alloy;
      seal.position.y = side * radius * 0.69;
    }
    const cap = MeshBuilder.CreateSphere(
      'Helmet crown',
      { diameter: 2 * radius + 0.006, slice: 0.25, segments: 20 },
      scene
    );
    cap.parent = shell;
    cap.material = alloy;
  }
  for (const m of shell.getChildMeshes()) m.isPickable = false;
  const observer = scene.onAfterAnimationsObservable.add(() => {
    if (!shell.isEnabled()) return;
    head.computeWorldMatrix(true);
    shell.setAbsolutePosition(head.getAbsolutePosition());
    shell.position.y += large ? 0.135 : 0.092;
  });
  shell.onDisposeObservable.addOnce(() => {
    scene.onAfterAnimationsObservable.remove(observer);
    gasket.dispose();
    amber.dispose();
    glass.dispose();
    alloy.dispose();
  });
  return shell;
}
// A single curved lens from temple to temple. All shell pieces meet on the
// same two swept boundaries, including the light below the chin.
function eclipseHelmet(
  shell: TransformNode,
  glass: StandardMaterial,
  ceramic: PBRMaterial,
  seal: PBRMaterial,
  light: StandardMaterial
) {
  glass.alpha = 0.14;
  glass.specularColor = new Color3(0.21, 0.23, 0.29);
  glass.specularPower = 152;
  glass.diffuseColor = Color3.FromHexString('#564783');
  glass.emissiveColor = new Color3(0.15, 0.18, 0.25);
  glass.emissiveFresnelParameters = new FresnelParameters({
    leftColor: Color3.FromHexString('#aebaff'),
    rightColor: Color3.Black(),
    power: 3,
  });
  glass.opacityFresnelParameters = new FresnelParameters({
    leftColor: Color3.White(),
    rightColor: new Color3(0.22, 0.22, 0.22),
    power: 2,
  });
  ceramic.albedoColor = Color3.FromHexString('#555773').toLinearSpace();
  ceramic.roughness = 0.32;
  seal.albedoColor = Color3.FromHexString('#121327').toLinearSpace();
  const span = 1.85;
  const bottom = (a: number) => -0.82 + 0.55 * (1 - Math.cos(a));
  const top = (a: number) => 0.63 - 0.32 * (1 - Math.cos(a));
  function surface(
    name: string,
    mat: StandardMaterial | PBRMaterial,
    from: number,
    to: number,
    lo: (a: number) => number,
    hi: (a: number) => number,
    rows: number,
    lift = 0
  ) {
    const pathArray = Array.from({ length: rows + 1 }, (_, j) =>
      Array.from({ length: 65 }, (_, i) => {
        const a = from + ((to - from) * i) / 64;
        const b = lo(a) + ((hi(a) - lo(a)) * j) / rows;
        const r = (0.194 + lift) * Math.cos(b);
        return new Vector3(r * Math.sin(a), (0.194 + lift) * Math.sin(b), r * Math.cos(a) - 0.009);
      })
    );
    const mesh = MeshBuilder.CreateRibbon(
      name,
      { pathArray, sideOrientation: Mesh.DOUBLESIDE },
      shell.getScene()
    );
    mesh.material = mat;
    mesh.parent = shell;
  }
  surface((shell.parent?.name ?? shell.name) + ' visor', glass, -span, span, bottom, top, 26);
  surface(
    'Eclipse rear',
    seal,
    span,
    2 * Math.PI - span,
    () => -Math.PI / 2,
    () => Math.PI / 2,
    36
  );
  surface('Brow', ceramic, -span, span, top, () => Math.PI / 2, 18);
  surface('Chin', ceramic, -span, span, () => -Math.PI / 2, bottom, 16);
  surface('Visor seal', seal, -span, span, top, (a) => top(a) + 0.06, 2, 0.001);
  surface('Jaw gasket', seal, -span, span, (a) => bottom(a) - 0.1, bottom, 3, 0.001);
  surface(
    'Luminous rim',
    light,
    -span,
    span,
    (a) => bottom(a) - 0.074,
    (a) => bottom(a) - 0.05,
    1,
    0.002
  );
}
