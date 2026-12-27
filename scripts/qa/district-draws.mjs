// Count actual GPU submissions in one extra frame outside the timed interval.
// Include off-camera shadow casters and render targets that the active mesh list misses.
export async function drawCensus(page) {
  return page.evaluate(async () => {
    const s = window.scene,
      engine = s.getEngine();
    const pass = {},
      draws = [];
    const restore = [];
    for (const mesh of s.meshes) {
      if (!mesh._processRendering || mesh.isAnInstance) continue;
      let proto = Object.getPrototypeOf(mesh);
      while (proto && !Object.hasOwn(proto, '_processRendering'))
        proto = Object.getPrototypeOf(proto);
      if (!proto || restore.some((r) => r[0] === proto)) continue;
      const original = proto._processRendering;
      restore.push([proto, '_processRendering', original]);
      proto._processRendering = function (...args) {
        const previous = current;
        current = { name: this.name, material: this.material };
        try {
          return original.apply(this, args);
        } finally {
          current = previous;
        }
      };
    }
    let current;
    for (const key of ['drawElementsType', 'drawArraysType']) {
      const original = engine[key];
      restore.push([engine, key, original]);
      engine[key] = function (...args) {
        const id = engine.currentRenderPassId;
        const name = engine.getRenderPassNames?.()[id] ?? String(id);
        pass[name] = (pass[name] || 0) + 1;
        draws.push([name, current?.name, current?.material?.name, args[2], args[3]]);
        return original.apply(engine, args);
      };
    }
    try {
      await new Promise((resolve) => s.onAfterRenderObservable.addOnce(() => resolve()));
    } finally {
      for (const [o, k, f] of restore) o[k] = f;
    }
    return { pass, draws };
  });
}
