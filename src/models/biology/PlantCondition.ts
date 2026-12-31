import { PBRMaterial, type Color3, type TransformNode } from '@babylonjs/core';
import type { FlowerPlot } from './FlowerGenes';
import { witherSeconds } from './PlantClimate';

// Ripeness changes the fruit geometry. Only four rebuilds per crop.
export const fruitStage = (p: FlowerPlot) =>
  p.health === 0 ? 0 : Math.floor((p.fruit ?? 0) * 4) / 4;

interface Appearance {
  surface: PBRMaterial;
  fresh: Color3;
  glow: Color3;
  health: number;
  wither: number;
  height: number;
}
const appearance = new WeakMap<TransformNode, Appearance>();

// Keep the original pigment and luminous colour so stress is reversible.
// Never rebuild geometry or scale a climbing vine away from its support
// while the plant is still alive.
export function applyCondition(node: TransformNode, plot: FlowerPlot, heightScale = 1) {
  const health = plot.health ?? 1;
  const wither = health === 0 ? (plot.wither ?? 0) / witherSeconds : 0;
  let look = appearance.get(node);
  if (!look) {
    if (health === 1) return;
    const surface = node.getChildMeshes()[0]?.material;
    if (!(surface instanceof PBRMaterial)) return;
    look = {
      surface,
      fresh: surface.albedoColor.clone(),
      glow: surface.emissiveColor.clone(),
      health: 1,
      wither: 0,
      height: heightScale,
    };
    appearance.set(node, look);
  }
  if (look.health === health && look.wither === wither && look.height === heightScale) return;
  look.health = health;
  look.wither = wither;
  look.height = heightScale;
  const { surface, fresh, glow } = look;
  const stress = 1 - health;
  const darken = 1 - 0.62 * wither;
  surface.albedoColor.set(
    fresh.r * (1 + 0.31 * stress) * darken,
    fresh.g * (1 - 0.74 * stress) * darken,
    fresh.b * (1 - 0.89 * stress) * darken
  );
  glow.scaleToRef(health, surface.emissiveColor);
  node.scaling.y = heightScale * (1 - 0.88 * wither * wither);
}
