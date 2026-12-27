// Shared by the dome and the distant edge of the streamed heightfield.
// Inputs and result use display space, after terrain tone mapping.
export const marsSky = `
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
vec3 marsSky(vec3 dir,vec3 horizon,vec3 zenith,vec3 toSun,float dust) {
  float elevation = max(0.,dir.y);
  float mu = max(dot(dir, toSun), 0.);
  vec3 sky = mix(horizon, zenith, 1. - exp(-elevation * (3.15 - dust*1.58)));
  sky += vec3(0.18,0.143,0.115) * pow(mu,5.);
  sky += vec3(0.6,0.62,0.67) * (0.43*pow(mu,180.) + smoothstep(0.99984,0.99994,mu));
  vec2 wind = dir.xz*4. + vec2(0.,dir.y*16.);
  sky += (.68*marsN(wind)+.32*marsN(wind*3.73)-.5)*.04;
  if (dir.y < .16) {
    vec2 az = dir.xz / max(.01,length(dir.xz));
    float h = marsSkyline(az);
    float veil = smoothstep(0., .075, elevation);
    float rim = 1.-smoothstep(h-.001,h+.001,dir.y);
    float bed = dir.y + .014*marsN(az*9.);
    float light = marsN(az*47.+bed*27.)*.21 + marsN(az*192.+bed*72.)*.14;
    light += .12*marsN(vec2(bed*256.,az.x*2.));
    float outcrop = marsSkyline(az + vec2(.19,.36))*.73;
    sky -= vec3(.086,.075,.062)*(1.-.78*dust)*veil*(1.-smoothstep(outcrop-.002,outcrop,dir.y));
    sky -= vec3(.171,.165,.15)*(1.-.72*dust)*rim*veil*(.97-light);
  }
  return sky;
}
`;
