import {
  MaterialDefines,
  MaterialPluginBase,
  PBRMaterial,
  RawTexture,
  Scene,
  Texture,
  UniformBuffer,
} from '@babylonjs/core';
import alea from 'alea';
import WorldManager from '@/models/terrain/WorldManager';
import { depositedDust, exposureTile, EXPOSURE_SIZE } from './ExposureTile';

export type CoatingFinish =
  | 'biomass'
  | 'cladding'
  | 'casting'
  | 'rover'
  | 'glazing'
  | 'fixedGlass'
  | 'route'
  | 'utility'
  | 'paving'
  | 'fitting';
const SIZE = 512;
const clamp = (v: number) => Math.max(0, Math.min(1, v));

// 3.2 metre repeat. R is pigment / recess visibility, G is the windblown
// dust field, BA encode signed normals. Bake once per scene.
export function claddingTile() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const height = new Float32Array(SIZE * SIZE);
  let seed = 0x73f01a;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  function field(w: number, h: number) {
    const lattice = Float32Array.from({ length: w * h }, random);
    return (x: number, y: number) => {
      const u = (x * w) / SIZE,
        v = (y * h) / SIZE;
      const a = Math.floor(u),
        b = Math.floor(v);
      const row = b * w,
        next = ((b + 1) % h) * w;
      const t = u - a,
        s = v - b;
      const sx = t * t * (3 - 2 * t),
        sy = s * s * (3 - 2 * s);
      const right = (a + 1) % w;
      return (
        (1 - sy) * (lattice[row + a] * (1 - sx) + lattice[row + right] * sx) +
        sy * (lattice[next + a] * (1 - sx) + lattice[next + right] * sx)
      );
    };
  }
  const cloud = field(6, 5),
    patch = field(19, 17),
    streak = field(99, 8),
    grit = field(114, 109);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const grain = random(),
        fine = grit(x, y),
        trail = streak(x, y);
      const mottling =
        cloud(x, y) * 0.68 + patch(x, y) * 0.42 + trail * 0.27 + fine * 0.21 + grain * 0.13;
      const ox = x % 256,
        oy = y % 128;
      const dx = Math.min(ox, 256 - ox),
        dy = Math.min(oy, 128 - oy);
      const dist = Math.min(dx, dy);
      const joint = clamp((2.3 - dist) * 0.86);
      const lip = clamp(1 - Math.abs(dist - 3.7) * 0.7);
      const d = Math.hypot(dx - 10, dy - 10);
      const bolt = clamp(3.8 - d),
        ring = clamp(1 - Math.abs(d - 3.1));
      const chipped =
        clamp((grain + fine * 0.68 + trail * 0.4 - 0.39) * 5) * clamp((10 - dist) / 7);
      const runoff = clamp((trail + 0.14) * 1.9) * clamp((60 - oy) / 49);
      const panel = ((x >> 8) * 3 + (y >> 7) * 7) % 5;
      const value =
        0.88 +
        (panel - 2) * 0.028 +
        0.29 * mottling +
        0.09 * fine -
        0.74 * joint +
        0.19 * lip +
        0.2 * bolt -
        0.66 * ring -
        0.14 * runoff -
        0.32 * chipped;
      height[i] =
        -0.85 * joint +
        0.12 * lip +
        0.4 * bolt -
        0.29 * ring -
        0.12 * chipped +
        0.055 * fine +
        0.025 * grain;
      data[i * 4] = Math.round(255 * clamp(value));
      data[i * 4 + 1] = Math.round(255 * clamp(0.49 + mottling + 0.21 * runoff));
    }
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const u = height[y * SIZE + ((x + SIZE - 1) % SIZE)] - height[y * SIZE + ((x + 1) % SIZE)];
      const v = height[((y + SIZE - 1) % SIZE) * SIZE + x] - height[((y + 1) % SIZE) * SIZE + x];
      const strength = 127.5 / Math.sqrt(1 + u * u + v * v);
      data[i * 4 + 2] = Math.round(127.5 + u * strength);
      data[i * 4 + 3] = Math.round(127.5 + v * strength);
    }
  return data;
}

interface Coating {
  texture: RawTexture;
  frame: number;
  x: number;
  z: number;
  weather?: number;
  exposure: RawTexture;
}
const tiles = new WeakMap<Scene, Coating>();
function coating(scene: Scene) {
  let state = tiles.get(scene);
  if (!state) {
    const texture = RawTexture.CreateRGBATexture(
      claddingTile(),
      SIZE,
      SIZE,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    texture.name = 'Panel joints and iron dust';
    texture.gammaSpace = false;
    texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
    texture.anisotropicFilteringLevel = 4;
    const exposure = RawTexture.CreateRGBATexture(
      exposureTile(),
      EXPOSURE_SIZE,
      EXPOSURE_SIZE,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    exposure.name = 'Oxidation, runoff, aggregate and fractures';
    exposure.gammaSpace = false;
    exposure.wrapU = exposure.wrapV = Texture.WRAP_ADDRESSMODE;
    exposure.anisotropicFilteringLevel = 4;
    state = { texture, exposure, frame: -1, x: 0, z: 0 };
    tiles.set(scene, state);
    scene.onDisposeObservable.addOnce(() => tiles.delete(scene));
  }
  return state;
}

/** Local coordinates keep the finish fixed when the world recentres.
 * The broad dust phase varies with the geographic location of a placed site. */
export class Cladding extends MaterialPluginBase {
  private state?: Coating;
  private readonly roverPhase?: number;
  constructor(
    material: PBRMaterial,
    private finish: CoatingFinish = 'cladding'
  ) {
    super(
      material,
      'Cladding',
      162,
      {
        TT_CLADDING: false,
        TT_CASTING: false,
        TT_ROVER: false,
        TT_ROUTE: false,
        TT_GLAZING: false,
        TT_FIXED: false,
        TT_PAVING: false,
        TT_FITTING: false,
        TT_BIOMASS: false,
      },
      true,
      true
    );
    // Terr-D's material names include its saved ID. Keep a different wear
    // pattern on each truck without coupling it to the moving world matrix.
    if (finish === 'rover') this.roverPhase = alea(material.name)();
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'Cladding';
  }
  setActive(scene: Scene, on: boolean) {
    if (on === !!this.state) return;
    this.state = on ? coating(scene) : undefined;
    this.markAllDefinesAsDirty();
  }
  prepareDefines(defines: MaterialDefines & { TT_CLADDING: boolean; TT_CASTING?: boolean }) {
    defines.TT_CLADDING = !!this.state;
    defines.TT_CASTING = !!this.state && this.finish !== 'cladding';
    Object.assign(defines, {
      TT_ROVER: !!this.state && this.finish === 'rover',
      TT_ROUTE: !!this.state && this.finish === 'route',
      TT_GLAZING: !!this.state && (this.finish === 'glazing' || this.finish === 'fixedGlass'),
      TT_PAVING: !!this.state && this.finish === 'paving',
      TT_FIXED: !!this.state && ['route', 'fixedGlass', 'utility'].includes(this.finish),
      TT_FITTING: !!this.state && this.finish === 'fitting',
      TT_BIOMASS: !!this.state && this.finish === 'biomass',
    });
  }
  getAttributes(names: string[]) {
    if (this.state && (this.finish === 'route' || this.finish === 'fixedGlass'))
      names.push('ttLane');
  }
  getSamplers(names: string[]) {
    names.push('ttCladding', 'ttExposure');
  }
  getUniforms() {
    return { ubo: [{ name: 'ttSite', size: 3, type: 'vec3' }], vertex: 'uniform vec3 ttSite;' };
  }
  bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    const s = this.state;
    if (!s) return;
    if (s.frame !== scene.getFrameId()) {
      const origin = WorldManager.getGlobalPlayerPosition();
      s.frame = scene.getFrameId();
      s.x = origin.x;
      s.z = origin.z;
      const climate = scene.metadata?.climate;
      s.weather = depositedDust(
        s.weather,
        climate?.dust ?? 0.4,
        climate?.moss ?? 0,
        climate?.basin ?? 0,
        scene.getEngine().getDeltaTime() || 16.67
      );
    }
    buffer.updateFloat3('ttSite', this.roverPhase ?? s.x, s.z, s.weather ?? 0.4);
    buffer.setTexture('ttExposure', s.exposure);
    buffer.setTexture('ttCladding', s.texture);
  }
  getCustomCode(stage: string): Record<string, string> {
    const varyings = `
    #if defined(TT_CLADDING) && defined(NORMAL)
      varying vec4 ttPart;
      varying vec4 ttFace;
      #if defined(TT_ROUTE) || (defined(TT_GLAZING) && defined(TT_FIXED))
        varying vec3 ttSpan;
      #endif
    #endif
    `;
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS:
          varyings +
          `
        #if defined(TT_ROUTE) || (defined(TT_GLAZING) && defined(TT_FIXED))
          attribute vec3 ttLane;
        #endif`,
        CUSTOM_VERTEX_UPDATE_WORLDPOS: `
      #if defined(TT_CLADDING) && defined(NORMAL)
        #ifdef TT_ROVER
          ttPart=vec4(positionUpdated,ttSite.x);
        #else
          vec2 site=finalWorld[3].xz+ttSite.xy;
          ttPart=vec4(positionUpdated,fract(dot(site,vec2(.0143,.0213))));
        #endif
        ttFace=vec4(normalUpdated,ttSite.z);
        #ifdef TT_FIXED
          // Utility tubes and the transit draw contain merged world vertices.
          ttPart=vec4(vPositionW,0.);
          ttPart.xz+=ttSite.xy;
        #endif
        #ifdef TT_PAVING
          // The editable round foundation stretches its source cylinder.
          ttPart.xz*=vec2(length(finalWorld[0].xyz),length(finalWorld[2].xyz));
        #endif
        #ifdef TT_FITTING
          ttPart.w=0.;
        #endif
        #if defined(TT_ROUTE) || (defined(TT_GLAZING) && defined(TT_FIXED))
          ttSpan=ttLane;
        #endif
      #endif`,
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS:
        varyings +
        `
      #if defined(TT_CLADDING) && defined(NORMAL)
        uniform sampler2D ttCladding;
        uniform sampler2D ttExposure;
        float ttRust;
        float ttPavement;
        float ttPowder;
        float ttCavity;
      #endif`,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
      #if defined(TT_CLADDING) && defined(NORMAL)
        vec3 axis=abs(ttFace.xyz);
        vec2 faceUV=axis.y>max(axis.x,axis.z)?ttPart.xz:
                     (axis.x>axis.z?ttPart.zy:ttPart.xy);
        ttRust=0.;
        ttPavement=0.;
        // Oblique coordinates avoid a hard axis switch over curved collars.
        vec2 continuousUV=vec2(ttPart.x+.613*ttPart.z,ttPart.y-.383*ttPart.z+.133*ttPart.x);
        vec2 patinaUV=mix(continuousUV,ttPart.xz,smoothstep(.83,.985,axis.y));
        #ifdef TT_FIXED
          patinaUV=axis.y>.94?ttPart.xz:continuousUV;
        #endif
        vec4 wear=texture2D(ttExposure,patinaUV*.429+vec2(ttPart.w));
        float rustSeat=0.;
        #ifdef TT_BIOMASS
          // Soil and growing tissue catch dust, without metal oxides.
          ttCavity=1.;
          ttPowder=(.02+.12*ttFace.w)*wear.r*smoothstep(-.1,.87,geometricNormalW.y);
          surfaceAlbedo=mix(surfaceAlbedo,vec3(.34,.149,.072),ttPowder);
        #elif defined(TT_GLAZING)
          // A translucent film on exposed panes and upward faces. Keep the
          // view through the centre clear even during peak dust events.
          float mist=smoothstep(.31,.83,wear.r*.84+wear.g*.12+wear.b*.04);
          float angleDust=smoothstep(.35,.98,geometricNormalW.y);
          float rimDust=.61;
          #ifdef TT_FIXED
            float ribDistance=abs(fract(ttSpan.y+.5)-.5);
            float ribs=1.-smoothstep(.02,.16,ribDistance);
            float sill=1.-smoothstep(.24,1.01,ttSpan.x);
            rimDust=.14+.86*max(max(sill,ribs),angleDust);
          #endif
          ttPowder=(.036+.19*ttFace.w+.08*angleDust)*mist*rimDust;
          ttCavity=1.;
          surfaceAlbedo=mix(surfaceAlbedo,vec3(.44,.23,.12),ttPowder);
          alpha+=min(1.-alpha,ttPowder*.42);
        #elif defined(TT_CASTING)
          // Cast housings have real seams and fasteners. Use only the tile's
          // noise channel, preserving the authored relief and alloy detail.
          #ifdef TT_FIXED
            faceUV=patinaUV;
          #endif
          float grain=texture2D(ttCladding,faceUV*1.15).g;
          float deposit=texture2D(ttCladding,faceUV*vec2(.42,.25)+ttPart.w).g;
          float base=1.-smoothstep(.06,.34,ttPart.y+.16*(deposit-.5));
          // Existing deposits stay on the same ledges as suspension tilts.
          #ifdef TT_ROVER
            float upward=normalize(ttFace.xyz).y;
          #else
            float upward=geometricNormalW.y;
          #endif
          float shelf=smoothstep(.35,.95,upward);
          float exposure=smoothstep(-.72,.1,upward);
          #ifdef TT_FIXED
            base=0.;
          #endif
          #ifdef TT_FITTING
            base*=.24;
          #endif
          ttCavity=1.-.22*base;
          ttPowder=clamp((base*.41+shelf*.23+.042+ttFace.w*.28)*
                         exposure*(.2+smoothstep(.18,.78,.55*deposit+.45*grain)),0.,.72);
          surfaceAlbedo=mix(surfaceAlbedo,vec3(.34,.154,.079),ttPowder);
          surfaceAlbedo*=.65+.55*grain+.16*deposit;
          rustSeat=.16+.40*base+.16*shelf+.25*grain;
          #ifdef TT_FITTING
            rustSeat*=.36;
          #endif
        #else
        vec2 uvPlate=faceUV*.3125+vec2(.25,.064);
        vec4 plate=texture2D(ttCladding,uvPlate);
        vec2 weatherUV=faceUV*vec2(.127,.091)+ttPart.w*vec2(1.,2.);
        float deposit=texture2D(ttCladding,weatherUV).g;
        float up=smoothstep(.22,.94,geometricNormalW.y);
        float baseDust=1.-smoothstep(.08,1.4,ttPart.y+.48*(deposit-.5));
        float exposed=smoothstep(-.8,-.03,geometricNormalW.y);
        float buildup=(baseDust*.55+up*.24+.035+ttFace.w*.215)*exposed;
        float fleck=smoothstep(.21,.9,.68*deposit+.32*plate.g);
        ttCavity=smoothstep(.18,.85,plate.r)*(1.-.43*(1.-smoothstep(-.05,.42,ttPart.y)));
        ttPowder=clamp(buildup*(.19+1.14*fleck)+.14*(1.-ttCavity),0.,.89);
        vec3 ironDust=vec3(.39,.173,.083)*(.61+.60*plate.g);
        surfaceAlbedo=mix(surfaceAlbedo,ironDust,ttPowder);
        surfaceAlbedo*=.13+1.01*plate.r;
        vec2 joint=abs(fract(uvPlate*vec2(2.,4.)+.5)-.5);
        float edge=1.-smoothstep(.006,.071,min(joint.x,joint.y));
        float drip=(1.-smoothstep(.02,.44,fract(-uvPlate.y*4.)))*smoothstep(.54,.83,wear.g);
        rustSeat=.105+.55*edge+.52*drip+.28*baseDust;
        #ifdef DETAIL
        vec2 slope=plate.ba*2.-1.;
        mat3 framePlate=cotangent_frame(normalW,vPositionW,uvPlate,vec2(1.));
        normalW=normalize(normalW+(framePlate[0]*slope.x+framePlate[1]*slope.y)*(1.-.46*ttPowder));
        #endif
        #endif
        #if defined(TT_PAVING) || defined(TT_ROUTE)
          #ifdef TT_ROUTE
            ttPavement=step(.5,ttSpan.z);
            float paint=step(1.5,ttSpan.z);
            float lateral=abs(ttSpan.x);
            float tracks=1.-smoothstep(.065,.23,abs(lateral-.79));
            float shoulder=smoothstep(.94,1.52,lateral);
            vec2 slab=ttPart.xz;
          #else
            ttPavement=1.;
            float paint=0.,tracks=0.,shoulder=0.;
            vec2 slab=ttPart.xz+ttPart.w;
          #endif
          // Derivatives and mip selection stay continuous across segment
          // boundaries, painted lines and tyre grooves.
          vec2 roadUV=slab*.165;
          vec4 gravel=texture2D(ttExposure,roadUV);
          vec4 speckle=texture2D(ttExposure,slab*.896);
          if(ttPavement>.5){
            float breakup=smoothstep(.18,.65,wear.r);
            float cut=smoothstep(.26,.89,gravel.a+(speckle.b-.5)*.31)*(.65+.35*breakup);
            float spall=smoothstep(.015,.24,gravel.a)*(1.-cut)*(.46+speckle.b);
            float grit=.58*speckle.b+.42*gravel.b;
            float chips=smoothstep(.59,.8,speckle.b*.52+gravel.r*.28+wear.r*.20);
            ttCavity=1.-.44*cut;
            float clearStrip=0.;
            #ifdef TT_ROUTE
              float traffic=1.-smoothstep(.82,1.25,lateral+.3*(gravel.r-.5));
              float atJoint=1.-smoothstep(.012,.084,abs(fract(ttSpan.y+.5)-.5));
              clearStrip=(.62*traffic+.24*paint)*(1.-.58*atJoint);
            #endif
            ttPowder=clamp(((.115+.27*ttFace.w+.48*shoulder-.15*tracks)*
              (.18+1.4*gravel.r)+.105*grit)*(1.-clearStrip),.018,.84);
            surfaceAlbedo=mix(surfaceAlbedo,vec3(.098,.094,.088),paint*chips);
            surfaceAlbedo*=.76+.48*speckle.b;
            surfaceAlbedo=mix(surfaceAlbedo,vec3(.40,.19,.087),ttPowder);
            surfaceAlbedo*=.43+grit*.86+gravel.r*.19-.14*tracks+.46*spall;
            surfaceAlbedo*=1.-.86*cut;
          }
        #endif
        #if !defined(TT_GLAZING) && !defined(TT_PAVING) && !defined(TT_BIOMASS)
          if(ttPavement<.5){
            float rustField=wear.r*.63+wear.g*.24+wear.b*.13;
            float pits=smoothstep(.56,.76,rustField);
            ttRust=clamp((pits+.18*smoothstep(.72,.94,wear.g))*rustSeat*1.55,0.,.88);
            vec3 oxide=mix(vec3(.095,.031,.012),vec3(.46,.129,.033),wear.b);
            surfaceAlbedo=mix(surfaceAlbedo,oxide,ttRust);
            ttCavity*=1.-.24*ttRust;
          }
        #endif
      #endif`,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
      #if defined(TT_CLADDING) && defined(NORMAL)
        metallicRoughness.r *= (1.-ttPowder)*(1.-ttRust)*(1.-ttPavement);
        metallicRoughness.g=mix(metallicRoughness.g,.86,max(ttRust,ttPavement));
        #ifdef TT_GLAZING
          metallicRoughness.g=mix(metallicRoughness.g,.44,ttPowder);
        #else
          metallicRoughness.g=clamp(mix(metallicRoughness.g,.94,ttPowder)+.08*(1.-ttCavity),.08,1.);
        #endif
      #endif`,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
      #if defined(TT_CLADDING) && defined(NORMAL) && !defined(UNLIT)
        float ttRecess=.52+.48*ttCavity;
        finalAmbient*=ttRecess;
        #ifdef REFLECTION
          finalIrradiance*=ttRecess;
          finalRadianceScaled*=ttRecess;
        #endif
      #endif`,
    };
  }
}
