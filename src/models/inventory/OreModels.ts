import { Color3, Mesh, MeshBuilder, PBRMaterial, Scene, TransformNode } from '@babylonjs/core';
export type OreItemId = 'iron_ore' | 'silica_ore';
export function isOreItem(id: string): id is OreItemId {
  return id === 'iron_ore' || id === 'silica_ore';
}
/** Raw rocks shared by icons, cargo, storage samples and drops. Grounded origin. */
export function createOreModel(id: OreItemId, prefix: string, scene: Scene): TransformNode {
  const root = new TransformNode(`${prefix}_ore`, scene),
    materials: PBRMaterial[] = [];
  root.metadata = { oreItemId: id, presentationOnly: true };
  const finish = (suffix: string, hex: string, roughness: number, metallic = 0) => {
    const material = new PBRMaterial(`${prefix}_${suffix}`, scene);
    material.albedoColor = Color3.FromHexString(hex).toLinearSpace();
    material.roughness = roughness;
    material.metallic = metallic;
    materials.push(material);
    return material;
  };
  if (id === 'iron_ore') {
    const rust = finish('hematite_rust', '#a64b2c', 0.87, 0.12),
      dark = finish('magnetite', '#37383a', 0.44, 0.64),
      ochre = finish('oxide_facets', '#d07d43', 0.91, 0.04);
    const pieces = [
      { p: [-0.12, 0.3, 0.02], s: [0.61, 0.43, 0.51], r: [0.13, 0.28, 0.31], m: rust },
      { p: [0.33, 0.2, -0.1], s: [0.35, 0.3, 0.33], r: [0.51, 0.8, 0.17], m: dark },
      { p: [-0.34, 0.16, -0.22], s: [0.31, 0.23, 0.32], r: [0.4, 0.2, 0.6], m: ochre },
      { p: [0.06, 0.55, 0.08], s: [0.24, 0.18, 0.28], r: [0.7, 0.2, 0.3], m: dark },
      { p: [-0.4, 0.2, 0.24], s: [0.2, 0.15, 0.18], r: [0.2, 0.1, 0.4], m: rust },
    ];
    pieces.forEach((part, i) => {
      const rock = MeshBuilder.CreateIcoSphere(
        `${prefix}_angular_iron_${i}`,
        { radius: 1, subdivisions: 1, flat: true },
        scene
      );
      rock.scaling.set(...(part.s as [number, number, number]));
      rock.position.set(...(part.p as [number, number, number]));
      rock.rotation.set(...(part.r as [number, number, number]));
      rock.material = part.m;
      rock.parent = root;
    });
  } else {
    const matrix = finish('silica_matrix', '#8d8270', 0.94),
      quartz = finish('milky_quartz', '#e9dfc8', 0.26),
      facet = finish('quartz_facet', '#fff3da', 0.18);
    const base = MeshBuilder.CreateIcoSphere(
      `${prefix}_silica_matrix`,
      { radius: 1, subdivisions: 1, flat: true },
      scene
    );
    base.scaling.set(0.61, 0.23, 0.48);
    base.position.y = 0.18;
    base.rotation.y = 0.4;
    base.material = matrix;
    base.parent = root;
    [
      [-0.22, 0.16, 0.0, 0.43, -0.27, 0.18],
      [0.12, 0.08, -0.1, 0.76, 0.1, -0.14],
      [0.35, 0.17, 0.16, 0.47, 0.25, 0.25],
      [-0.05, 0.22, 0.25, 0.39, -0.2, 0.22],
    ].forEach(([x, y, z, height, rx, rz], i) => {
      const crystal = new TransformNode(`${prefix}_quartz_crystal_${i}`, scene);
      crystal.parent = root;
      crystal.position.set(x, y, z);
      crystal.rotation.set(rx, i * 0.6, rz);
      const diameter = 0.28 + (i === 1 ? 0.09 : 0),
        tipHeight = diameter * 0.75;
      const prism = MeshBuilder.CreateCylinder(
        `${prefix}_quartz_prism_${i}`,
        { height, diameter, tessellation: 6 },
        scene
      );
      prism.position.y = height / 2;
      prism.material = quartz;
      prism.parent = crystal;
      const tip = MeshBuilder.CreateCylinder(
        `${prefix}_quartz_tip_${i}`,
        { height: tipHeight, diameterTop: 0, diameterBottom: diameter, tessellation: 6 },
        scene
      );
      tip.position.y = height + tipHeight / 2;
      tip.material = facet;
      tip.parent = crystal;
    });
  }
  let bottom = Infinity;
  for (const mesh of root.getChildMeshes()) {
    mesh.isPickable = false;
    mesh.checkCollisions = false;
    mesh.receiveShadows = true;
    mesh.computeWorldMatrix(true);
    bottom = Math.min(bottom, mesh.getBoundingInfo().boundingBox.minimumWorld.y);
  }
  for (const child of root.getChildren())
    if (child instanceof TransformNode) child.position.y -= bottom;
  // Repeated cargo and storage samples retain only three material batches.
  for (const material of materials) {
    const parts = root
      .getChildMeshes()
      .filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.material === material);
    if (parts.length < 2) continue;
    const batch = Mesh.MergeMeshes(parts, true, true);
    if (batch) {
      batch.parent = root;
      batch.isPickable = false;
      batch.checkCollisions = false;
      batch.receiveShadows = true;
    }
  }
  // Batching bakes rotated bounds. Ground the resulting real geometry again so
  // loose rocks and inspection samples cannot hover on conservative AABBs.
  let groundedBottom = Infinity;
  for (const mesh of root.getChildMeshes()) {
    mesh.computeWorldMatrix(true);
    groundedBottom = Math.min(groundedBottom, mesh.getBoundingInfo().boundingBox.minimumWorld.y);
  }
  for (const child of root.getChildren())
    if (child instanceof TransformNode) child.position.y -= groundedBottom;
  root.onDisposeObservable.addOnce(() => materials.forEach((m) => m.dispose(false, false)));
  return root;
}
