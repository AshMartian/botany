import { observeUtilityView } from '@/models/building/FactoryVisibility';
import { toRaw } from 'vue';
import { Mesh, type Scene } from '@babylonjs/core';

interface Bundle {
  draw: Mesh;
  parts: Mesh[];
  mask: number;
}

// The line renderer bakes its paths in engine space. It replaces the source
// meshes on a path edit or rebase and swaps light materials on a state change.
// Keep those exact meshes for per-line reticle hits, including fitting faces.
export function utilityBatches(scene: Scene) {
  const bundles = new Map<string, Bundle>();
  let enclosed = false;
  function select({ draw, parts, mask }: Bundle) {
    draw.layerMask = enclosed ? 0 : mask;
    for (const part of parts) part.layerMask = enclosed ? mask : 0;
  }
  observeUtilityView(toRaw(scene), (sealed) => {
    if (sealed === enclosed) return;
    enclosed = sealed;
    for (const bundle of bundles.values()) select(bundle);
  });
  return (routes: Iterable<Mesh[]>) => {
    const groups = new Map<string, Mesh[]>();
    for (const parts of routes) {
      // Moving belts and signal markers remain separate.
      if (parts.length !== 4 || !parts[0].name.startsWith('site-')) continue;
      const center = parts[0].getBoundingInfo().boundingBox.center;
      const cell = Math.round(center.x / 96) + ',' + Math.round(center.z / 96) + ':';
      for (const part of parts) {
        if (!part.material || part.isDisposed()) continue;
        const key = cell + part.material.uniqueId;
        let group = groups.get(key);
        if (!group) groups.set(key, (group = []));
        group.push(part);
      }
    }
    for (const [key, old] of bundles) {
      const parts = groups.get(key);
      if (
        parts &&
        parts.length === old.parts.length &&
        parts.every((part, i) => part === old.parts[i])
      ) {
        groups.delete(key);
        continue;
      }
      old.draw.dispose();
      for (const part of old.parts) if (!part.isDisposed()) part.layerMask = old.mask;
      bundles.delete(key);
    }
    for (const [key, parts] of groups) {
      if (parts.length < 2) continue;
      const draw = Mesh.MergeMeshes(parts, false, true);
      if (!draw) continue;
      draw.name = 'utility/' + key;
      draw.isPickable = draw.checkCollisions = false;
      draw.freezeWorldMatrix();
      for (const part of parts)
        if (!part.parent && !part.isWorldMatrixFrozen) part.freezeWorldMatrix();
      const bundle = { draw, parts, mask: parts[0].layerMask };
      select(bundle);
      bundles.set(key, bundle);
    }
  };
}
