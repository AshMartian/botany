import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mapColdCanvasProbe } from './map-cold-api-once.mjs';
function fixture() {
  class Canvas {
    constructor(planet = true) {
      this.w = 300;
      this.h = 150;
      this.classList = { contains: () => planet };
      this.available = true;
    }
    get width() {
      return this.w;
    }
    set width(n) {
      this.w = Number(n);
    }
    get height() {
      return this.h;
    }
    set height(n) {
      this.h = Number(n);
    }
    getContext() {
      return this.available ? {} : null;
    }
    getBoundingClientRect() {
      return { width: 1280, height: 800 };
    }
  }
  let time = 0;
  const window = {};
  vm.runInNewContext(`(${mapColdCanvasProbe.toString()})()`, {
    HTMLCanvasElement: Canvas,
    window,
    performance: { now: () => ++time },
    WeakSet,
  });
  return { canvas: new Canvas(), other: new Canvas(false), rows: window.__COLD_API__ };
}
test('records actual presize and later identical-value resets with context phase and CSS/backing dimensions', () => {
  const { canvas: c, rows } = fixture();
  c.width = 640;
  c.height = 400;
  c.getContext('webgl2');
  c.width = 640;
  c.height = 400;
  assert.deepEqual(
    Array.from(rows, (r) => [r.name, r.phase]),
    [
      ['canvas.width', 'before-context'],
      ['canvas.height', 'before-context'],
      ['getContext:webgl2', 'before-context'],
      ['canvas.width', 'after-context'],
      ['canvas.height', 'after-context'],
    ]
  );
  assert.equal(rows[0].before.width, 300);
  assert.equal(rows[0].after.width, 640);
  assert.equal(rows[1].after.height, 400);
  assert.equal(rows[2].backing.width, 640);
  assert.equal(rows[2].succeeded, true);
  assert.equal(rows[3].before.width, rows[3].after.width);
  assert.equal(rows[3].css.width, 1280);
  assert.equal(rows[3].css.height, 800);
});
test('failed context creation does not mislabel later presize as after-context; ignores unrelated canvases', () => {
  const { canvas: c, other, rows } = fixture();
  c.available = false;
  c.getContext('webgl2');
  c.width = 500;
  other.width = 10;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].succeeded, false);
  assert.equal(rows[1].phase, 'before-context');
});
test('bounded evidence retains at most4096 records', () => {
  const { canvas: c, rows } = fixture();
  for (let i = 0; i < 4100; i++) c.width = 640;
  assert.equal(rows.length, 4096);
});
