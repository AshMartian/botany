import { Vector4 } from '@babylonjs/core';
import alea from 'alea';
import { createNoise2D } from 'simplex-noise';

const shape = createNoise2D(alea('mars-banks-1'));
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const width = 112;
const depth = 78;

// Four surrounding nodes of a moving weather grid. The weight of a node
// falls to zero before it leaves the neighbourhood, even during a rebase.
// Components are engine-space centre XYZ and peak extinction relative to haze.
export function updateFogBanks(
  banks: readonly Vector4[],
  x: number,
  z: number,
  originX: number,
  originZ: number,
  seconds: number,
  dust: number,
  height: (x: number, z: number) => number | undefined,
  vegetation: (x: number, z: number) => number
) {
  const phase = (seconds % 86400) * ((2 * Math.PI) / 86400);
  const u = (x + originX - 76 * Math.sin(phase * 173)) / width;
  const v = (z + originZ - 43 * Math.cos(phase * 137)) / depth;
  for (let i = 0; i < 4; i++) {
    const col = Math.floor(u) + (i & 1);
    const row = Math.floor(v) + (i >> 1);
    const turbulence = shape(col * 0.71, row * 0.71);
    const lift = shape(col * 0.41 + 5.7, row * 0.41 - 2.4);
    const bx = x + (col - u) * width + turbulence * 14;
    const bz = z + (row - v) * depth + lift * 10;
    const y = height(bx, bz);
    if (y === undefined) {
      banks[i].set(0, 0, 0, 0);
      continue;
    }
    // Low points retain windblown sediment. On steep slopes a shallow
    // bank intersects the hillside and thins above the exposed ridge.
    const lip =
      ((height(bx + 19, bz) ?? y) +
        (height(bx - 19, bz) ?? y) +
        (height(bx, bz + 13) ?? y) +
        (height(bx, bz - 13) ?? y)) /
      4;
    const shelter = clamp((lip - y) / 5);
    const green = vegetation(bx, bz);
    const weight = (1 - (col - u) ** 4) * (1 - (row - v) ** 4);
    const density =
      (0.12 + 1.37 * dust + 0.65 * shelter) * (1 + 0.35 * turbulence) * (1 - 0.66 * green) +
      0.33 * green;
    banks[i].set(bx, y + 1.9 + lift * 1.65 + 1.25 * dust, bz, density * weight);
  }
}

// Integrate the density 1 - radius² over the part of a camera ray inside
// each ellipsoid. In unit-sphere coordinates the primitive is h² t - t³/3,
// with t measured from the closest approach and h the half chord. Evaluate
// all four chords together, clipping at the eye and the visible surface.
export const bankIntegral = `
    vec3 ttRay = vPositionW - vEyePosition.xyz;
    vec3 ttScale = vec3(1.0/69.0, 1.0/9.5, 1.0/43.0);
    vec3 ttSegment = ttRay*ttScale;
    float ttLen = max(0.0001,length(ttSegment));
    vec3 ttDir = ttSegment/ttLen;
    vec4 ttX = (marsBankX - vEyePosition.x)*ttScale.x;
    vec4 ttY = (marsBankY - vEyePosition.y)*ttScale.y;
    vec4 ttZ = (marsBankZ - vEyePosition.z)*ttScale.z;
    vec4 ttAlong = ttX*ttDir.x + ttY*ttDir.y + ttZ*ttDir.z;
    vec4 ttH2 = max(vec4(0.),vec4(1.) + ttAlong*ttAlong - ttX*ttX - ttY*ttY - ttZ*ttZ);
    vec4 ttH = sqrt(ttH2);
    vec4 ttA = clamp(-ttAlong,-ttH,ttH);
    vec4 ttB = clamp(vec4(ttLen)-ttAlong,-ttH,ttH);
    vec4 ttChord = (ttB-ttA)*(ttH2 - (ttB*ttB + ttA*ttB + ttA*ttA)/3.);
    float ttBankPath = max(0.,dot(ttChord,marsBankWeight))*length(ttRay)/ttLen;
`;
