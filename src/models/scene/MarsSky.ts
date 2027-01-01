import type { Quaternion, UniformBuffer } from '@babylonjs/core';

export function bindSkyRotation(buffer: UniformBuffer, name: string, q?: Quaternion) {
  buffer.updateFloat4(name, q?.x ?? 0, q?.y ?? 0, q?.z ?? 0, q?.w ?? 1);
}

// Shared by the dome and the distant edge of the streamed heightfield.
// Inputs and result use display space, after terrain tone mapping.
export const marsSky = `
// Quaternion from rendered axes into the observer's local sky. On foot this
// is the identity. Sun, horizon and view ray all use the same tangent basis.
vec3 marsSkyRay(vec3 ray, vec4 q) {
  return ray + 2. * cross(q.xyz, cross(q.xyz, ray) + q.w * ray);
}
// Broad suspended dust and a distant, eroded skyline. Sampling a
// circle in noise space keeps the horizon continuous through north.
float marsHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
  q += dot(q,q.yzx+19.19);
  return fract((q.x+q.y)*q.z);
}
float marsN(vec2 p) {
  vec2 c=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(marsHash(c),marsHash(c+vec2(1.,0.)),f.x),
             mix(marsHash(c+vec2(0.,1.)),marsHash(c+vec2(1.)),f.x),f.y);
}
float marsSkyline(vec2 p) {
  float cap = marsN(p*4.1)+.29*marsN(p*11.)+.12*marsN(p*35.);
  float bench = smoothstep(.69,.8,cap)*.024;
  return .011 + .047*cap + bench + .005*marsN(p*102.)+.0021*marsN(p*237.);
}
// Low quality keeps the solar disc and twilight but skips procedural detail.
// Chord distance resolves the small (~0.35 degree) disc even at high noon.
vec3 marsAir(vec3 dir,vec3 horizon,vec3 zenith,vec3 toSun,float dust,float clearance) {
  float elevation = max(0.,dir.y);
  vec3 sky = mix(horizon, zenith, 1. - exp(-elevation * (3.15 - dust*1.58)));
  float twilight = smoothstep(-.15, .02, toSun.y);
  float air = twilight * (1. - .69*dust);
  float mu = clamp(dot(dir,toSun), 0., 1.);
  float blue = 1.-smoothstep(.025, .24, toSun.y);
  sky += air * mix(vec3(.18,.143,.115),vec3(-.08,.09,.26),blue) * pow(mu,5.);
  sky += air * mix(vec3(.42,.37,.31),vec3(.06,.28,.58),blue) * pow(mu,130.);
  float visible = smoothstep(-.001,.001,clearance);
  sky += visible * air * vec3(.6,.63,.71) * pow(mu,2200.);
  // Roll off highlights before adding the disc. Clipped glare otherwise
  // turns into a second white disc many times the apparent solar diameter.
  vec3 bright = max(vec3(0.), sky - .72);
  sky -= bright * bright / (bright + .24);
  float disc = 1.-smoothstep(.0021,.0041,length(dir-toSun));
  sky += vec3(1.,.96,.87) * disc * visible * (1.-.36*dust);
  return sky;
}
vec3 marsLight(vec3 dir,vec3 horizon,vec3 zenith,vec3 toSun,float dust) {
  return marsAir(dir,horizon,zenith,toSun,dust,dir.y);
}
vec3 marsSky(vec3 dir,vec3 horizon,vec3 zenith,vec3 toSun,float dust) {
  vec2 az = dir.xz / max(.01,length(dir.xz));
  float h = 0., outcrop = 0.;
  if (dir.y < .16) {
    h = marsSkyline(az);
    outcrop = marsSkyline(az + vec2(.19,.36))*.73;
  }
  // Foreground ridges hide the disc, while the diffuse twilight remains.
  vec3 sky = marsAir(dir,horizon,zenith,toSun,dust,dir.y-max(h,outcrop));
  float elevation = max(0.,dir.y);
  float day = smoothstep(-.15, .12, toSun.y);
  if (day < 1. && elevation > .04) {
    // Stereographic star field, fixed in the sky as the camera pans.
    vec2 grid = dir.xz/(1.+elevation)*224.;
    vec2 cell = floor(grid);
    float seed = marsHash(cell);
    vec2 offset = .18+.64*vec2(marsHash(cell+1.7), marsHash(cell+6.4));
    float peak = 1.-smoothstep(0.,.18,length(fract(grid)-offset));
    sky += peak*smoothstep(.972,1.,seed)*(1.-day)*(1.-dust)*smoothstep(.04,.32,elevation);
  }
  vec2 wind = dir.xz*4. + vec2(0.,dir.y*16.);
  sky += (.68*marsN(wind)+.32*marsN(wind*3.73)-.5)*.04*day;
  if (dir.y < .16) {
    float veil = smoothstep(0., .075, elevation) * (.28+.72*day);
    float rim = 1.-smoothstep(h-.001,h+.001,dir.y);
    float bed = dir.y + .014*marsN(az*9.);
    float light = marsN(az*47.+bed*27.)*.21 + marsN(az*192.+bed*72.)*.14;
    light += .12*marsN(vec2(bed*256.,az.x*2.));
    sky -= vec3(.086,.075,.062)*(1.-.78*dust)*veil*(1.-smoothstep(outcrop-.002,outcrop,dir.y));
    sky -= vec3(.171,.165,.15)*(1.-.72*dust)*rim*veil*(.97-light);
  }
  return sky;
}
`;
