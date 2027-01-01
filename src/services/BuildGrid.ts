import { Mesh, ShaderMaterial, Vector2, VertexData, type Scene } from '@babylonjs/core';
import { BUILD_GRID_CELL as CELL } from '@/models/building/BuildGrid';
import {
  resourcePosition,
  resourceToLocal,
  type Point2,
  type SpatialContext,
} from '@/models/machines/Spatial';
import { surveySurfaceKey } from './SurveyOverlay';

/** Bounded terrain guides. One non-pickable mesh; no per-frame terrain queries.
 * Grid UVs use the water resource frame, including chart changes and rebases. */
export function buildGrid(scene: Scene, home: Point2, context: SpatialContext) {
  const mesh = new Mesh('build-grid', scene);
  mesh.isPickable = false;
  const material = new ShaderMaterial(
    'Build guides',
    scene,
    {
      vertexSource: `precision highp float;
      attribute vec3 position;
      attribute vec2 uv;
      uniform mat4 worldViewProjection;
      uniform vec2 home;
      varying vec2 grid, ground;
      void main(){
        grid=uv; ground=position.xz-home;
        gl_Position=worldViewProjection*vec4(position,1.);
      }`,
      fragmentSource: `precision highp float;
      varying vec2 grid, ground;
      uniform float minor, majors;
      float line(vec2 p){
        vec2 width=max(fwidth(p),vec2(.0001));
        vec2 d=abs(fract(p-.5)-.5)/width;
        return 1.-smoothstep(.5,1.35,min(d.x,d.y));
      }
      void main(){
        float fade=1.-smoothstep(30.,48.,length(ground));
        float major=line(grid+vec2(.5));
        float fine=line(grid*4.);
        float alpha=max(major*.29*majors,fine*.12*minor)*fade;
        if(alpha<.003) discard;
        gl_FragColor=vec4(vec3(.73,.83,.77),alpha);
      }`,
    },
    {
      attributes: ['position', 'uv'],
      uniforms: ['worldViewProjection', 'home', 'minor', 'majors'],
      needAlphaBlending: true,
    }
  );
  material.backFaceCulling = false;
  material.setVector2('home', new Vector2(home.x, home.z));
  mesh.material = material;
  const center = resourcePosition(home, context);
  center.x = Math.round(center.x / CELL) * CELL;
  center.z = Math.round(center.z / CELL) * CELL;
  let previous: string | undefined;
  let missing = true;
  return {
    update(snap: boolean, water = false) {
      material.setFloat('minor', Number(snap));
      material.setFloat('majors', Number(!water));
      const key = surveySurfaceKey();
      if (key === previous && !missing) return;
      previous = key;
      missing = false;
      const positions: number[] = [],
        uvs: number[] = [],
        indices: number[] = [],
        loaded: boolean[] = [];
      const extent = CELL * 4 + CELL / 2,
        steps = extent * 2;
      for (let row = 0; row <= steps; row++) {
        for (let col = 0; col <= steps; col++) {
          const x = col - extent,
            z = row - extent;
          const p = resourceToLocal({ x: center.x + x, z: center.z + z }, context);
          const near = Math.hypot(p.x - home.x, p.z - home.z) < 49;
          const ground = near ? window.terrainManager?.sampleHeightAtEngine(p.x, p.z) : undefined;
          if (near && !ground) missing = true;
          const n = loaded.length,
            above = n - steps - 1;
          loaded.push(!!ground);
          positions.push(p.x, (ground?.y ?? 0) + 0.06, p.z);
          uvs.push(x / CELL, z / CELL);
          if (row && col && ground && loaded[n - 1] && loaded[above] && loaded[above - 1])
            indices.push(above - 1, n - 1, n, above - 1, n, above);
        }
      }
      const data = new VertexData();
      data.positions = positions;
      data.uvs = uvs;
      data.indices = indices;
      data.applyToMesh(mesh, true);
    },
    dispose: () => mesh.dispose(false, true),
  };
}
