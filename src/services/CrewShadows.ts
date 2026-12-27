import { Mesh, VertexData, type AbstractMesh } from '@babylonjs/core';

// The stock suit is split by pigment. Opaque shadow depth needs only one
// draw, but still needs every triangle and all four weights on every vertex.
export function crewCasters(meshes: AbstractMesh[]) {
  // Keep cutouts (eyelashes, hair) on their alpha-tested materials.
  const suit = meshes.filter(
    (m): m is Mesh =>
      m instanceof Mesh &&
      /\/ Field suit_primitive\d+$/.test(m.name) &&
      !!m.material &&
      !m.material.needAlphaBlendingForMesh(m) &&
      !m.material.needAlphaTestingForMesh(m)
  );
  const first = suit[0];
  if (
    suit.length < 2 ||
    !first.skeleton ||
    first.skeleton.needInitialSkinMatrix ||
    !first.material ||
    suit.some(
      (m) =>
        m.parent !== first.parent ||
        m.skeleton !== first.skeleton ||
        !m.isVisible ||
        m.visibility !== 1 ||
        !m.isEnabled(false) ||
        m.morphTargetManager ||
        m.animations.length ||
        !m.position.equalsToFloats(0, 0, 0) ||
        !m.scaling.equalsToFloats(1, 1, 1) ||
        !m.rotation.equalsToFloats(0, 0, 0) ||
        (m.rotationQuaternion && !m.rotationQuaternion.equalsToFloats(0, 0, 0, 1)) ||
        m.isUsingPivotMatrix() ||
        m.numBoneInfluencers !== 4 ||
        m.sideOrientation !== first.sideOrientation ||
        !m.material ||
        m.material.backFaceCulling !== first.material?.backFaceCulling ||
        !m.isVerticesDataPresent('matricesIndices') ||
        !m.isVerticesDataPresent('matricesWeights')
    )
  )
    return meshes;
  const data = suit.map((m) => VertexData.ExtractFromMesh(m, true, true));
  const merged = data[0].merge(data.slice(1), true, false, true);
  const caster = new Mesh(first.name.split(' / ')[0] + ' / suit shadow', first.getScene());
  merged.applyToMesh(caster);
  caster.parent = first.parent;
  caster.skeleton = first.skeleton;
  caster.material = first.material;
  caster.sideOrientation = first.sideOrientation;
  // Explicit shadow render lists ignore camera layer masks.
  caster.layerMask = 0;
  caster.isPickable = false;
  caster.metadata = { shadowOnly: true };
  return [...meshes.filter((m) => !suit.includes(m as Mesh)), caster];
}
