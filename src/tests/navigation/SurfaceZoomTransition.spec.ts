import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import SurfaceSurvey from '@/views/gui/SurfaceSurvey.vue';
import { useTerrainStore } from '@/stores/terrainStore';
import { useAppStore } from '@/stores/appStore';
const liveTiles = vi.hoisted(() => ({ request: vi.fn(), cache: new Map<string, unknown>(),listener:null as null|((change:any)=>void) }));
vi.mock('@/models/navigation/LiveMapTileAdapter', () => ({
  getLiveMapTileAdapter: () => ({
    subscribe: (listener:any) => {liveTiles.listener=listener;return ()=>{liveTiles.listener=null;};},
    peek: () => undefined,
    diagnostics: () => ({}),
    overview: () => Promise.reject(new Error('No global source in geometry test')),
    request: liveTiles.request,
  }),
}));
function context2d() {
  return new Proxy(
    {},
    {
      get: (_target, key) =>
        key === 'measureText'
          ? () => ({ width: 10 })
          : key === 'createImageData'
            ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
            : () => undefined,
      set: () => true,
    }
  );
}
beforeEach(() => {
  setActivePinia(createPinia());
  // Isolate the RAF scheduler from jsdom's shared interval when tests switch clocks.
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>setTimeout(()=>callback(performance.now()),16));
  vi.stubGlobal('cancelAnimationFrame',(id:number)=>clearTimeout(id));
  liveTiles.request.mockReset();
  liveTiles.request.mockImplementation(
    (r: { chart: string; lod: number; x: number; z: number; pixels: number }) =>
      Promise.resolve({
        ...r,
        key: `${r.lod}:${r.x}:${r.z}:${r.pixels}`,
        width: r.pixels,
        height: r.pixels,
        bounds: {
          x: r.x * 128 * 2 ** r.lod,
          z: r.z * 128 * 2 ** r.lod,
          width: 128 * 2 ** r.lod,
          height: 128 * 2 ** r.lod,
        },
        rgba: new Uint8ClampedArray(r.pixels * r.pixels * 4),
        heights: new Float32Array(r.pixels * r.pixels),
        coverage: { native: 1, overview: 0, missing: 0 },
        revision: 1,
        waterMode: 'none',
      })
  );
  vi.spyOn(useTerrainStore(), 'loadPersistedChunk').mockResolvedValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context2d() as CanvasRenderingContext2D
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    }
  );
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No network in component test')));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(extra: { initialSpan?: number; entrySpan?: number } = {}) {
  return render(SurfaceSurvey, {
    props: {
      focus: { x: 800, z: 4608 },
      selected: { x: 200, z: 300 },
      sites: [],
      level: 0,
      water: false,
      patches: false,
      structures: false,
      ...extra,
    },
  });
}
function pointer(element: Element, name: string, values: Record<string, number>) {
  const event = new Event(name, { bubbles: true });
  Object.assign(event, { button: 0, pointerId: 1, clientX: 200, clientY: 150 }, values);
  element.dispatchEvent(event);
}
test('keeps local fine tiles on small movement even after adapter cache eviction',async()=>{
  vi.useFakeTimers();const view=setup({initialSpan:128,entrySpan:128});
  await vi.advanceTimersByTimeAsync(800);
  const before=liveTiles.request.mock.calls.length;
  await view.rerender({focus:{x:801,z:4608}});await vi.advanceTimersByTimeAsync(20);
  expect(liveTiles.request.mock.calls.length).toBe(before);
  view.unmount();
});
test('does not cancel useful fine requests when the view moves within their footprint',async()=>{
  vi.useFakeTimers();const make=liveTiles.request.getMockImplementation()!;
  const signals:AbortSignal[]=[];
  liveTiles.request.mockImplementation((r:any,signal:AbortSignal)=>{
    if(r.pixels===256){signals.push(signal);return new Promise(()=>undefined);}
    return make(r,signal);
  });
  const view=setup({initialSpan:128,entrySpan:128});await vi.advanceTimersByTimeAsync(751);
  expect(signals.length).toBeGreaterThan(0);
  await view.rerender({focus:{x:801,z:4608}});await vi.advanceTimersByTimeAsync(20);
  expect(signals.every(signal=>!signal.aborted)).toBe(true);view.unmount();
});
test('real dirty terrain refreshes retained fine tiles without downgrading their resolution',async()=>{
  vi.useFakeTimers();const view=setup({initialSpan:128,entrySpan:128});await vi.advanceTimersByTimeAsync(800);
  liveTiles.request.mockClear();
  liveTiles.listener!({chart:'raster',rect:{x:800,z:4608,width:1,height:1}});
  await vi.advanceTimersByTimeAsync(40);
  expect(liveTiles.request.mock.calls.length).toBeGreaterThan(0);
  expect(liveTiles.request.mock.calls.every(([r])=>r.pixels===256&&r.lod===-1)).toBe(true);
  view.unmount();
});
test('completes useful native work before upgrading instead of aborting it at the fine dwell boundary',async()=>{
  vi.useFakeTimers();const make=liveTiles.request.getMockImplementation()!;
  const native:{r:any;signal:AbortSignal;resolve:(value:any)=>void}[]=[];
  liveTiles.request.mockImplementation((r:any,signal:AbortSignal)=>r.pixels===128?new Promise(resolve=>native.push({r,signal,resolve})):make(r,signal));
  const view=setup({initialSpan:128,entrySpan:128});await vi.advanceTimersByTimeAsync(800);
  expect(native.length).toBeGreaterThan(0);expect(native.every(row=>!row.signal.aborted)).toBe(true);
  for(const row of native)row.resolve(await make(row.r,row.signal));
  await vi.advanceTimersByTimeAsync(0);
  expect(liveTiles.request.mock.calls.some(([r])=>r.pixels===256&&r.lod===-1)).toBe(true);
  view.unmount();
});
test('actually draws retained sharp parents while a finer zoom LOD is pending, within the cache bound',async()=>{
  vi.useFakeTimers();
  const state:Record<string,unknown>={globalAlpha:1};
  const context=new Proxy(state,{get:(target,key)=>key==='createImageData'?(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}):key==='measureText'?()=>({width:10}):Reflect.get(target,key)??(()=>undefined),set:(target,key,value)=>Reflect.set(target,key,value)});
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
  const callbacks=new Map<number,FrameRequestCallback>();let next=0;
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{callbacks.set(++next,callback);return next;});
  vi.stubGlobal('cancelAnimationFrame',(id:number)=>callbacks.delete(id));
  const flush=()=>{const pending=[...callbacks.values()];callbacks.clear();pending.forEach(callback=>callback(performance.now()));};
  const view=setup({initialSpan:128,entrySpan:128});await vi.advanceTimersByTimeAsync(1000);
  const make=liveTiles.request.getMockImplementation()!;
  liveTiles.request.mockImplementation((r:any,signal:AbortSignal)=>r.lod===-2?new Promise(()=>undefined):make(r,signal));
  const canvas=view.getByLabelText(/Surface survey/) as HTMLCanvasElement&{liveMapSnapshot:()=>any;liveMapDiagnostics:()=>any};
  for(let i=0;i<4;i++)await fireEvent.wheel(canvas,{deltaY:-1});
  await vi.advanceTimersByTimeAsync(40);
  flush();
  const snapshot=canvas.liveMapSnapshot();
  expect(snapshot.view.renderedView.span).toBeLessThan(64);
  expect(snapshot.view.renderedTiles.some((tile:any)=>tile.role==='current'&&tile.width===256&&tile.bounds.width===64&&tile.opacity>0&&tile.pixelDensity===4)).toBe(true);
  expect(canvas.liveMapDiagnostics().tileCount).toBeLessThanOrEqual(16);
  view.unmount();
});
test('pinch bursts paint and synchronize the latest footprint once per animation frame', async () => {
  const pending = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
  const flush = () => {
    const callbacks = [...pending.values()];
    pending.clear();
    callbacks.forEach((callback) => callback(16));
  };
  const view = setup({ initialSpan: 900, entrySpan: 900 });
  expect(view.emitted().ready).toHaveLength(1);
  await view.rerender({ globeAvailable: true });
  flush();
  const before = view.emitted().viewchange?.length ?? 0;
  const canvas = view.getByLabelText(/Surface survey/);
  Object.assign(canvas, { setPointerCapture: () => undefined });
  pointer(canvas, 'pointerdown', { pointerId: 1, clientX: 150 });
  pointer(canvas, 'pointerdown', { pointerId: 2, clientX: 250 });
  pointer(canvas, 'pointermove', { pointerId: 2, clientX: 255 });
  pointer(canvas, 'pointermove', { pointerId: 2, clientX: 260 });
  expect(view.emitted().viewchange?.length ?? 0).toBe(before);
  expect(pending.size).toBe(1);
  flush();
  const views = view.emitted().viewchange as [{ span: number }][];
  expect(views).toHaveLength(before + 1);
  expect(views[views.length - 1][0].span).toBeCloseTo(900 / 1.1);
  pointer(canvas, 'pointermove', { pointerId: 2, clientX: 265 });
  expect(pending.size).toBe(1);
  await view.rerender({ active: false });
  expect(pending.size).toBe(0);
  await view.rerender({ active: true });
  expect(pending.size).toBe(1);
  view.unmount();
  expect(pending.size).toBe(0);
});
test('zooming outward at the widest survey scale returns the panned view center once', async () => {
  const view = setup();
  const canvas = view.getByLabelText(/Surface survey/);
  Object.assign(canvas, { setPointerCapture: () => undefined });
  pointer(canvas, 'pointerdown', {});
  pointer(canvas, 'pointermove', { clientX: 240 });
  pointer(canvas, 'pointerup', { clientX: 240 });
  await fireEvent.click(view.getByLabelText('Zoom out on surface'));
  await fireEvent.click(view.getByLabelText('Zoom out on surface'));
  expect(view.emitted().zoomout).toHaveLength(1);
  const point = (view.emitted().zoomout as unknown[][])[0][0] as { x: number; z: number };
  expect(point.x).toBeCloseTo(748.8, 6);
  expect(point.z).toBe(4608);
  expect(view.emitted().select).toBeUndefined();
});
test('a pinch beyond the outer scale requests the globe without selecting a destination', async () => {
  const view = setup();
  const canvas = view.getByLabelText(/Surface survey/);
  Object.assign(canvas, { setPointerCapture: () => undefined });
  pointer(canvas, 'pointerdown', { pointerId: 1, clientX: 150 });
  pointer(canvas, 'pointerdown', { pointerId: 2, clientX: 250 });
  pointer(canvas, 'pointermove', { pointerId: 2, clientX: 190 });
  pointer(canvas, 'pointerup', { pointerId: 2, clientX: 190 });
  pointer(canvas, 'pointerup', { pointerId: 1, clientX: 150 });
  expect(view.emitted().zoomout).toHaveLength(1);
  expect(view.emitted().select).toBeUndefined();
});

test('the retained inactive survey does not leave hidden zoom controls in the tab order', async () => {
  const view = setup();
  await view.rerender({ active: false });
  expect((view.getByLabelText('Zoom in on surface') as HTMLButtonElement).disabled).toBe(true);
  expect((view.getByLabelText('Zoom out on surface') as HTMLButtonElement).disabled).toBe(true);
});

test('surface dragging coasts briefly after release and cancels momentum when hidden', async () => {
  const pending = new Map<number, FrameRequestCallback>();
  let next = 0,
    now = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => pending.delete(id));
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const view = setup();
  const canvas = view.getByLabelText(/Surface survey/);
  Object.assign(canvas, { setPointerCapture: () => undefined });
  pointer(canvas, 'pointerdown', {});
  now = 16;
  pointer(canvas, 'pointermove', { clientX: 240 });
  pointer(canvas, 'pointerup', { clientX: 240 });
  expect(pending.size).toBeGreaterThan(0);
  const callbacks = [...pending.values()];
  pending.clear();
  now = 48;
  callbacks.forEach((callback) => callback(now));
  await fireEvent.click(view.getByLabelText('Zoom out on surface'));
  const point = (view.emitted().zoomout as unknown[][])[0][0] as { x: number; z: number };
  expect(point.x).toBeLessThan(748.8);
  expect(view.emitted().select).toBeUndefined();
  await view.rerender({ active: false });
  expect(pending.size).toBe(0);
});

test('panning streams new tiles before release and keeps completed neighboring tiles', async () => {
  vi.useFakeTimers();
  const images: { onload: (() => void) | null }[] = [];
  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 1024;
      naturalHeight = 1024;
      src = '';
      constructor() {
        images.push(this);
      }
    }
  );
  const fetcher = vi.mocked(fetch);
  const view = setup();
  await vi.advanceTimersByTimeAsync(0);
  expect(liveTiles.request).toHaveBeenCalledTimes(9);
  expect(
    liveTiles.request.mock.calls.every(([request]) => request.pixels === 64 && request.lod >= 2)
  ).toBe(true);
  images.forEach((image) => image.onload?.());
  await vi.advanceTimersByTimeAsync(0);
  expect(fetcher).not.toHaveBeenCalled();
  const canvas = view.getByLabelText(/Surface survey/);
  Object.assign(canvas, { setPointerCapture: () => undefined });
  pointer(canvas, 'pointerdown', {});
  pointer(canvas, 'pointermove', { clientX: 300 });
  await vi.advanceTimersByTimeAsync(130);
  await vi.advanceTimersByTimeAsync(260);
  expect(
    liveTiles.request.mock.calls.some(([request]) => request.pixels === 128 && request.lod === 0)
  ).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
  pointer(canvas, 'pointercancel', {});
  view.unmount();
});

test('a globe-scale survey preserves its entry footprint and delays detailed tiles until zoomed closer', async () => {
  const view = setup({ initialSpan: 900, entrySpan: 900 });
  await Promise.resolve();
  await Promise.resolve();
  expect(view.container.querySelector('.surface-survey')?.getAttribute('data-detail-span')).toBe(
    '900'
  );
  expect(fetch).not.toHaveBeenCalled();
  await fireEvent.click(view.getByLabelText('Zoom out on surface'));
  const exit = (view.emitted().zoomout as unknown[][])[0];
  expect(exit[1]).toBe(900);
  await fireEvent.click(view.getByLabelText('Zoom in on surface'));
  await Promise.resolve();
  await Promise.resolve();
  expect(liveTiles.request).toHaveBeenCalledTimes(9);
  expect(liveTiles.request.mock.calls.every(([request]) => request.pixels === 64)).toBe(true);
  expect(view.container.querySelector('.surface-survey')?.getAttribute('data-detail-span')).toBe(
    '540'
  );
});

test('reports refinement from the visible base rather than an offscreen finished neighbour', async () => {
  vi.useFakeTimers();
  const make = liveTiles.request.getMockImplementation()!;
  let finish: ((tile: unknown) => void) | undefined;
  liveTiles.request.mockImplementation((r) => {
    if (r.lod === -2 && r.x === 25 && r.z === 145 && r.pixels === 256)
      return new Promise(resolve => { finish = resolve; });
    return make(r);
  });
  const view=render(SurfaceSurvey,{props:{focus:{x:804,z:4644},selected:{x:804,z:4644},sites:[],level:0,water:false,patches:false,structures:false,initialSpan:32,entrySpan:128}});
  await vi.advanceTimersByTimeAsync(800);
  const surface=view.container.querySelector('.surface-survey')!;
  expect(surface.getAttribute('data-map-refinement')).not.toBe('fine');
  const nativeRequests=liveTiles.request.mock.calls.map(([r])=>r).filter(r=>r.lod===-2&&r.pixels===256);
  expect(nativeRequests[0]).toMatchObject({x:25,z:145});
  expect(finish).toBeTypeOf('function');
  finish!(await make({chart:'raster',lod:-2,x:25,z:145,pixels:256}));
  await vi.advanceTimersByTimeAsync(0);
  expect(surface.getAttribute('data-map-refinement')).toBe('fine');
  expect(surface.getAttribute('data-center-x')).toBe('804');
  expect(surface.getAttribute('data-center-z')).toBe('4644');
  view.unmount();
});
test.each([{ mobile: false, pixels: 256 }, { mobile: true, pixels: 128 }])('uses bounded close subtiles with the existing dwell and pixel cap: $pixels', async ({ mobile, pixels }) => {
  vi.useFakeTimers(); useAppStore().isMobile = mobile;
  const view = setup({ initialSpan: 16, entrySpan: 128 });
  await vi.advanceTimersByTimeAsync(0);
  expect(liveTiles.request.mock.calls.every(([r]) => r.lod >= 2 && r.pixels === 64)).toBe(true);
  await vi.advanceTimersByTimeAsync(250);
  expect(liveTiles.request.mock.calls.some(([r]) => r.lod === -4 && r.pixels === 128)).toBe(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(liveTiles.request.mock.calls.some(([r]) => r.lod === -4 && r.pixels === pixels)).toBe(true);
  expect(liveTiles.request.mock.calls.every(([r]) => r.pixels <= pixels)).toBe(true);
  const canvas = view.getByLabelText(/Surface survey/) as HTMLCanvasElement & { liveMapDiagnostics: () => any };
  const diagnostics = canvas.liveMapDiagnostics();
  expect(diagnostics.tileCount).toBeLessThanOrEqual(16);
  expect(diagnostics.visibleTileCount).toBeLessThanOrEqual(9);
  expect(view.container.querySelector('.surface-survey')?.getAttribute('data-map-lod')).toBe('-4');
  view.unmount();
});

test('accepts fully unavailable native tops and paints them opaquely without an old-roof fade', async () => {
  const alphas: number[] = [], state: Record<string, unknown> = { globalAlpha: 1 };
  const ctx = new Proxy(state, {
    get: (target, key) => key === 'drawImage' ? () => alphas.push(Number(target.globalAlpha))
      : key === 'measureText' ? () => ({ width: 10 })
      : key === 'createImageData' ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) })
      : Reflect.get(target, key) ?? (() => undefined),
    set: (target, key, value) => Reflect.set(target, key, value),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  liveTiles.request.mockImplementation((r: any) => Promise.resolve({ ...r,
    key: `${r.lod}:${r.x}:${r.z}:${r.pixels}`, width: r.pixels, height: r.pixels,
    bounds: { x: r.x * 128 * 2 ** r.lod, z: r.z * 128 * 2 ** r.lod, width: 128 * 2 ** r.lod, height: 128 * 2 ** r.lod },
    rgba: new Uint8ClampedArray(r.pixels * r.pixels * 4).fill(255), heights: new Float32Array(r.pixels * r.pixels).fill(NaN),
    unavailable: new Uint8Array(r.pixels * r.pixels).fill(1), coverage: { native: 0, overview: 0, missing: r.pixels * r.pixels }, revision: 2, waterMode: 'none',
  }));
  const view = setup({ initialSpan: 128, entrySpan: 128 });
  await view.rerender({ globeAvailable: true, selected: { x: 800, z: 4608 } });
  const surface = view.container.querySelector('.surface-survey');
  await waitFor(() => expect(surface?.getAttribute('data-map-unavailable')).toBe('true'));
  expect(surface?.getAttribute('data-map-native')).toBe('0');
  expect(Number(surface?.getAttribute('data-map-missing'))).toBeGreaterThan(0);
  expect(view.getByRole('status').textContent).toContain('cave floor not mapped');
  const canvas = view.getByLabelText(/Surface survey/) as HTMLCanvasElement & { liveMapDiagnostics: () => any; liveMapSnapshot: () => any };
  const diagnostics = canvas.liveMapDiagnostics(), snapshot = canvas.liveMapSnapshot();
  expect(snapshot.tiles.length).toBeGreaterThan(0);
  expect(diagnostics.canvasCount).toBe(snapshot.tiles.length);
  expect(diagnostics.retainedBytes).toBe(snapshot.tiles.reduce((sum: number, tile: any) => sum + tile.width * tile.height * 9, 0));
  alphas.length = 0;
  await fireEvent.click(view.getByLabelText('Zoom in on surface'));
  await waitFor(() => expect(alphas.length).toBeGreaterThan(0));
  expect(alphas.every(alpha => alpha === 1)).toBe(true);
  expect((view.emitted('height') as unknown[][] | undefined)?.some(row => row[1] === null && row[2] === 'surface unavailable; cave floor not mapped')).toBe(true);
  view.unmount();
});
test('aggressive near-to-far zoom retains complete dense viewport and admits required replacement tiles',async()=>{
 vi.useFakeTimers();const view=setup({initialSpan:16,entrySpan:128});
 await vi.advanceTimersByTimeAsync(1200);
 for(let i=0;i<3;i++){await fireEvent.click(view.getByLabelText('Zoom out on surface'));await vi.advanceTimersByTimeAsync(1200);}
 const surface=view.container.querySelector('.surface-survey');
 const c=view.getByLabelText(/Surface survey/) as HTMLCanvasElement&{liveMapDiagnostics:()=>any};
 expect(surface?.getAttribute('data-map-refinement')).toBe('fine');
 expect(c.liveMapDiagnostics().tileCount).toBeLessThanOrEqual(16);
 view.unmount();
});
test('invalidated retained fine images are not drawn over a refreshed coarser unavailable top',async()=>{
 const state:Record<string,unknown>={globalAlpha:1};
 const ctx=new Proxy(state,{get:(target,key)=>key==='createImageData'?(w:number,h:number)=>({data:new Uint8ClampedArray(w*h*4)}):key==='measureText'?()=>({width:10}):Reflect.get(target,key)??(()=>undefined),set:(target,key,value)=>Reflect.set(target,key,value)});
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
 vi.useFakeTimers();const view=setup({initialSpan:32,entrySpan:128});await vi.advanceTimersByTimeAsync(1200);
 const make=liveTiles.request.getMockImplementation();
 if(!make)throw Error('Missing tile fixture');
 liveTiles.request.mockImplementation((r:any,signal:AbortSignal)=>r.lod<=-3?new Promise(()=>undefined):Promise.resolve(make(r,signal)).then((tile:any)=>({...tile,unavailable:new Uint8Array(tile.width*tile.height).fill(1),coverage:{native:0,overview:0,missing:1}})));
 liveTiles.listener?.({chart:'raster',rect:{x:0,z:0,width:18432,height:9216},revision:2});
 await fireEvent.click(view.getByLabelText('Zoom out on surface'));await vi.advanceTimersByTimeAsync(1200);
 const c=view.getByLabelText(/Surface survey/) as HTMLCanvasElement&{liveMapDiagnostics:()=>any};
 await vi.advanceTimersByTimeAsync(64);
 const d=c.liveMapDiagnostics();expect(d.renderedTiles.length).toBeGreaterThan(0);
 expect(d.renderedTiles.every((row:any)=>!row.stale&&row.role==='current')).toBe(true);
 expect(view.container.querySelector('.surface-survey')?.getAttribute('data-map-unavailable')).toBe('true');
 view.unmount();
});
test('credits a complete denser retained viewport while all newly requested coarser tiles remain pending',async()=>{
 vi.useFakeTimers();
 const view=render(SurfaceSurvey,{props:{focus:{x:816,z:4624},selected:{x:816,z:4624},sites:[],level:0,water:false,patches:false,structures:false,initialSpan:50,entrySpan:128}});
 await vi.advanceTimersByTimeAsync(1200);
 const make=liveTiles.request.getMockImplementation();if(!make)throw Error('Missing tile fixture');
 liveTiles.request.mockImplementation((r:any,signal:AbortSignal)=>r.lod===-1?new Promise(()=>undefined):make(r,signal));
 await fireEvent.click(view.getByLabelText('Zoom out on surface'));await vi.advanceTimersByTimeAsync(1200);
 const surface=view.container.querySelector('.surface-survey');
 expect(surface?.getAttribute('data-map-lod')).toBe('-1');
 expect(surface?.getAttribute('data-map-refinement')).toBe('fine');
 expect(view.getByRole('status').textContent).toContain('Surface ready');
 expect(view.getByRole('status').textContent).not.toContain('Loading');
 expect(Number(surface?.getAttribute('data-map-native'))).toBeGreaterThan(0);
 view.unmount();
});
