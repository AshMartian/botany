import {
  Mesh,
  ShaderMaterial,
  Vector2,
  VertexBuffer,
  VertexData,
  type Scene,
} from '@babylonjs/core';
import {
  CELL,
  MAX_LENS_LITRES,
  survey,
  surveyLocal,
  type Quantities,
} from '@/models/machines/Irrigation';
import { resourceToLocal, type Point2, type SpatialContext } from '@/models/machines/Spatial';

// Include partial lenses on the edge of the reach ring, even across a floating-origin shift.
export function reachableLenses(home: Point2, reach: number, context: SpatialContext) {
  const center = surveyLocal(home, {}, context);
  const extent = Math.ceil(reach / CELL);
  const cells = [];
  for (let i = -extent; i <= extent; i++) {
    for (let j = -extent; j <= extent; j++) {
      const lens = survey({ x: center.x + i * CELL, z: center.z + j * CELL });
      const { x, z } = resourceToLocal(lens, context);
      const corners = [-0.5, 0.5].flatMap((u) =>
        [-0.5, 0.5].map((v) =>
          resourceToLocal({ x: lens.x + u * CELL, z: lens.z + v * CELL }, context)
        )
      );
      const dx = Math.max(
        0,
        Math.min(...corners.map((p) => p.x)) - home.x,
        home.x - Math.max(...corners.map((p) => p.x))
      );
      const dz = Math.max(
        0,
        Math.min(...corners.map((p) => p.z)) - home.z,
        home.z - Math.max(...corners.map((p) => p.z))
      );
      if (Math.hypot(dx, dz) < reach) cells.push({ resource: lens, x, z });
    }
  }
  return cells;
}

const shader = {
  vertexSource: `precision highp float;
    attribute vec3 position;
    attribute vec2 uv, uv2;
    uniform mat4 worldViewProjection;
    uniform vec2 home;
    varying vec2 local, level, ground;
    void main(){
      local=uv;
      level=uv2;
      ground=position.xz-home;
      gl_Position=worldViewProjection*vec4(position,1.);
    }`,
  fragmentSource: `precision highp float;
    varying vec2 local, level, ground;
    uniform float reach;
    void main(){
      float radius=length(ground);
      if(radius>reach) discard;
      float wet=step(.000001,level.x);
      float selected=level.y;
      float edge=1.-max(abs(local.x),abs(local.y));
      float border=1.-smoothstep(.002,.013+selected*.014,edge);
      float glow=1.-smoothstep(.025,.32,edge);
      float broken=step(.3,fract((local.x+local.y)*6.));
      vec3 water=mix(vec3(.018,.17,.77),vec3(.04,.94,1.),level.x);
      vec3 color=mix(vec3(.18,.22,.29),water,wet);
      color=mix(color,vec3(.67,.98,1.),border*(.32+selected*.68));
      float alpha=mix(.1*glow*broken,(.13+.43*level.x)*glow,wet);
      alpha+=border*(.18+.28*wet+.25*selected)+.08*selected*glow;
      gl_FragColor=vec4(color,alpha*(1.-smoothstep(reach-.45,reach,radius)));
    }`,
};

// One depth-tested, non-pickable mesh. Duplicate seam vertices so the GPU
// never interpolates water from a neighbouring cell into a dry one.
export function constructionIce(
  scene: Scene,
  home: Point2,
  reach: number,
  context: SpatialContext
) {
  const cells = reachableLenses(home, reach, context);
  const mesh = new Mesh('construction-ice', scene);
  mesh.isPickable = false;
  const material = new ShaderMaterial('buried-ice', scene, shader, {
    attributes: ['position', 'uv', 'uv2'],
    uniforms: ['worldViewProjection', 'home', 'reach'],
    needAlphaBlending: true,
  });
  material.backFaceCulling = false;
  material.setVector2('home', new Vector2(home.x, home.z));
  material.setFloat('reach', reach);
  mesh.material = material;
  const steps = CELL * 2;
  const count = (steps + 1) ** 2;
  const readings = new Float32Array(cells.length * count * 2);
  let retry: number | undefined;
  function drape() {
    const positions: number[] = [],
      indices: number[] = [],
      uvs: number[] = [];
    const loaded: boolean[] = [];
    let missing = false;
    for (const cell of cells) {
      for (let row = 0; row <= steps; row++) {
        for (let col = 0; col <= steps; col++) {
          const u = col / steps - 0.5,
            v = row / steps - 0.5;
          const { x, z } = resourceToLocal(
            { x: cell.resource.x + u * CELL, z: cell.resource.z + v * CELL },
            context
          );
          const near = Math.hypot(x - home.x, z - home.z) <= reach + 1;
          const ground = near ? window.terrainManager?.sampleHeightAtEngine(x, z) : undefined;
          if (near && !ground) missing = true;
          const n = loaded.length,
            above = n - steps - 1;
          loaded.push(!!ground);
          positions.push(x, (ground?.y ?? 0) + 0.075, z);
          uvs.push(u * 2, v * 2);
          if (row && col && ground && loaded[n - 1] && loaded[above] && loaded[above - 1])
            indices.push(above - 1, n - 1, n, above - 1, n, above);
        }
      }
    }
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    data.uvs = uvs;
    data.uvs2 = readings;
    data.applyToMesh(mesh, true);
    if (missing) retry = window.setTimeout(drape, 750);
  }
  drape();
  return {
    cells,
    update(spent: Quantities, focus?: string) {
      cells.forEach((cell, i) => {
        const amount = survey(cell.resource, spent).left / MAX_LENS_LITRES;
        const active = Number(cell.resource.key === focus);
        for (let j = i * count * 2; j < (i + 1) * count * 2; j += 2) {
          readings[j] = amount;
          readings[j + 1] = active;
        }
      });
      mesh.updateVerticesData(VertexBuffer.UV2Kind, readings);
    },
    dispose() {
      window.clearTimeout(retry);
      mesh.dispose(false, true);
    },
  };
}
