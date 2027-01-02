import { Mesh, ShaderMaterial, VertexData, VertexBuffer, type Scene } from '@babylonjs/core';
import type { SurveyReading } from '@/models/terrain/SurveyReadings';

// Separate UVs per discovery keep cell boundaries sharp. Use screen-space line widths
// so the same outlines work for both the suit and a zoomed-out planning camera.
const shader = {
  vertexSource: `precision highp float;
    attribute vec3 position;
    attribute vec2 uv, uv2;
    uniform mat4 worldViewProjection;
    varying vec2 point, reading;
    void main(){
      point=uv;
      reading=uv2;
      gl_Position=worldViewProjection*vec4(position,1.);
    }`,
  fragmentSource: `precision highp float;
    varying vec2 point, reading;
    uniform float heat;
    void main(){
      bool water=reading.x<.5;
      bool silica=reading.x>1.5;
      float strength=reading.y;
      float radius=water ? max(abs(point.x),abs(point.y)) : length(point);
      float pixel=clamp(fwidth(radius),.001,.12);
      if(radius>1.) discard;
      vec3 tint=water ? vec3(.12,.89,1.) : silica ? vec3(.84,.55,1.) : vec3(1.,.63,.13);
      vec3 ink=vec3(.025,.075,.13);
      float wet=step(.00001,strength);
      float distance=(1.-radius)/pixel;
      float rim=1.-smoothstep(water ? 1. : 2.,water ? 2. : 3.,distance);
      float keyline=1.-smoothstep(water ? 2. : 3.,water ? 3. : 4.,distance);
      // Silica is dashed, iron solid. Empty deposits get a muted, broken edge.
      if(silica && radius>.5) rim*=step(.2,fract(atan(point.y,point.x)*2.54648));
      if(wet<.5) rim*=step(.5,fract((point.x+point.y)*7.));
      vec3 fill=mix(ink,tint,.28+.72*strength);
      if(!water) fill*=1.-.28*radius;
      vec3 border=mix(ink,mix(tint,vec3(1.),.19),rim);
      float opacity=mix(water ? .045 : .13,.5,heat)*mix(.35,1.,wet);
      // Water reads as an inward glow; keep terrain visible at the centre.
      if(water) opacity=(1.-smoothstep(.025,.32,1.-radius))*(.09+.35*strength)*mix(.35,1.,wet);
      gl_FragColor=vec4(mix(fill,border,keyline),mix(opacity,water ? .72 : .96,keyline));
    }`,
};

// TerrainManager samples native chunk positions. Edits and seam stitching advance
// terrainNormalRevision. Include streaming, origin changes and readiness as well.
export function surveySurfaceKey() {
  let key = '';
  for (const [id, chunk] of window.terrainManager?.loadedChunks ?? []) {
    const mesh = chunk.getMesh();
    if (!mesh || !chunk.isFullyReady()) continue;
    const { x, y, z } = mesh.position;
    key += `${id}:${mesh.uniqueId}:${mesh.metadata?.terrainNormalRevision ?? 0}:${x},${y},${z};`;
  }
  return key;
}

export function surveyLayer(scene: Scene, water: boolean) {
  const mesh = new Mesh(water ? 'Surveyed water cells' : 'Surveyed ore veins', scene);
  mesh.isPickable = false;
  // Draw ore over water at intersections without bypassing world depth.
  mesh.alphaIndex = water ? 0 : 1;
  const material = new ShaderMaterial('Survey contours', scene, shader, {
    attributes: ['position', 'uv', 'uv2'],
    uniforms: ['worldViewProjection', 'heat'],
    needAlphaBlending: true,
  });
  material.backFaceCulling = false;
  mesh.material = material;
  const steps = water ? 3 : 6;
  const stride = (steps + 1) ** 2 * 2;
  let surface: string | undefined;
  let previous: SurveyReading[] = [];
  let levels: number[] = [];
  return {
    update(readings: SurveyReading[], heat: boolean, key: string) {
      material.setFloat('heat', Number(heat));
      // Readings are fresh snapshots. Pumping and extraction change the tint,
      // but never move a vertex. A camera orbit alone needs no buffer uploads.
      if (
        surface === key &&
        readings.length === previous.length &&
        readings.every((r, i) => {
          const p = previous[i];
          return p.x === r.x && p.z === r.z && p.radius === r.radius && p.item === r.item;
        })
      ) {
        let changed = false;
        for (let i = 0; i < readings.length; i++) {
          if (previous[i].strength === readings[i].strength) continue;
          changed = true;
          for (let j = i * stride + 1; j < (i + 1) * stride; j += 2)
            levels[j] = readings[i].strength;
        }
        if (changed && mesh.isVisible) mesh.updateVerticesData(VertexBuffer.UV2Kind, levels);
        previous = readings;
        return;
      }
      surface = key;
      previous = readings;
      levels = [];
      const positions: number[] = [],
        uvs: number[] = [],
        indices: number[] = [];
      const loaded: boolean[] = [];
      for (const reading of readings) {
        const kind = water ? 0 : reading.item === 'iron_ore' ? 1 : 2;
        for (let row = 0; row <= steps; row++)
          for (let col = 0; col <= steps; col++) {
            const u = (col * 2) / steps - 1,
              v = (row * 2) / steps - 1;
            const x = reading.x + u * reading.radius,
              z = reading.z + v * reading.radius;
            const ground = window.terrainManager?.sampleHeightAtEngine(x, z);
            const n = loaded.length,
              above = n - steps - 1;
            loaded.push(!!ground);
            positions.push(x, (ground?.y ?? 0) + (water ? 0.14 : 0.16), z);
            uvs.push(u, v);
            levels.push(kind, reading.strength);
            if (row && col) {
              if (loaded[above - 1] && loaded[n - 1] && loaded[above])
                indices.push(above - 1, n - 1, above);
              if (loaded[above] && loaded[n - 1] && ground) indices.push(above, n - 1, n);
            }
          }
      }
      mesh.isVisible = indices.length > 0;
      if (!mesh.isVisible) return;
      const data = new VertexData();
      data.positions = positions;
      data.indices = indices;
      data.uvs = uvs;
      data.uvs2 = levels;
      data.applyToMesh(mesh, true);
    },
    dispose: () => mesh.dispose(false, true),
  };
}
