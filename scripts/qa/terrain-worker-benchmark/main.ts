import {
  initVolumeKernel,
  clearVolumeKernelCache,
  buildVolumePatch,
  previewVolumeCutSummary,
} from "@/models/terrain/VolumeKernel";
import { computeExcavation } from "@/models/terrain/ExcavationCompute";
import {
  newExcavation,
  isExcavation,
  type ExcavationState,
  type SavedVolumePatch,
} from "@/models/terrain/ExcavationState";
import type {
  ExcavationJob,
  ExcavationJobReply,
} from "@/models/terrain/ExcavationJob";
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const check = (ok: unknown, text: string) => {
  if (!ok) throw Error(text);
};
function canonical(v: unknown): unknown {
  if (ArrayBuffer.isView(v))
    return Array.from(v as unknown as ArrayLike<number>);
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  return v;
}
const serialized = (v: unknown) => JSON.stringify(canonical(v));
async function hash(v: unknown) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(serialized(v)),
      ),
    ),
  ]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("");
}
function patch(x: number, z: number): SavedVolumePatch {
  return {
    key: `${x}:${z}:0:0`,
    origin: { x: x * 8, y: -10, z: z * 8 },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
    cuts: [
      {
        id: `old-${x}-${z}`,
        center: { x: x * 8 + 4, y: -4, z: z * 8 + 4 },
        radius: 0.4,
      },
    ],
    chunkX: x,
    chunkZ: z,
    resolution: 9,
    gridX: 0,
    gridZ: 0,
  };
}
type CaseJob = Exclude<ExcavationJob, { kind: "meshes" }>;
function fixture(sectors: number, scenario: string): CaseJob {
  const state = newExcavation();
  for (let z = 0; z < Math.sqrt(sectors); z++)
    for (let x = 0; x < Math.sqrt(sectors); x++) {
      const p = patch(x, z);
      state.patches[p.key] = p;
    }
  const p = state.patches["0:0:0:0"];
  if (scenario !== "connected")
    p.cuts = [
      [0, -2, 0],
      [1, 2, 0],
      [2, 0, -2],
      [3, 0, 2],
    ].map(([i, dx, dz]) => ({
      id: `trench${i}`,
      center: { x: 4 + dx, y: -1, z: 4 + dz },
      radius: 1.5,
      axis: { x: 0, y: 2, z: 0 },
    }));
  state.manualRemainder = 0.375;
  state.autoOrdinal.legacy = 17;
  state.autoRemainder = { legacy: 2.25 };
  const job: Extract<ExcavationJob, { kind: "cut" }> = {
    kind: "cut",
    state,
    patches: [p],
    brush: { id: "undercut", center: { x: 4, y: -2.5, z: 4 }, radius: 1.5 },
    manual: false,
    regions: [],
    voids: {},
  };
  if (scenario === "restored") {
    const result = computeExcavation(job);
    return {
      kind: "support",
      state: JSON.parse(JSON.stringify(result.state)),
      seeds: [p.key],
      id: "restore",
    };
  }
  return job;
}
function client() {
  const worker = new Worker(
    new URL("/src/models/terrain/Excavation.worker.ts", import.meta.url),
    { type: "module" },
  );
  let serial = 0;
  const pending = new Map<
    number,
    { yes: (v: ExcavationJobReply) => void; no: (e: Error) => void }
  >();
  worker.onmessage = ({ data }: MessageEvent<ExcavationJobReply>) => {
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    data.error ? p.no(Error(data.error)) : p.yes(data);
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.no(Error(e.message || "Worker error"));
    pending.clear();
  };
  return {
    async request(job: ExcavationJob) {
      const id = ++serial;
      return await new Promise<ExcavationJobReply>((yes, no) => {
        pending.set(id, { yes, no });
        worker.postMessage({ id, job });
      });
    },
    close() {
      worker.terminate();
    },
  };
}
function heartbeat() {
  const intervals: number[] = [],
    rafs: number[] = [];
  let frame = 0,
    active = true;
  const timer = setInterval(() => intervals.push(performance.now()), 4);
  const tick = () => {
    if (!active) return;
    rafs.push(performance.now());
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return {
    snapshot(start: number, end: number) {
      const summarize = (all: number[]) => {
        const times = all.filter((t) => t > start && t < end),
          points = [start, ...times, end],
          gaps = points.slice(1).map((v, i) => v - points[i]);
        return {
          callbacks: times.length,
          timestamps: times.map((t) => t - start),
          maxGapMs: Math.max(...gaps),
        };
      };
      return { interval: summarize(intervals), raf: summarize(rafs) };
    },
    close() {
      active = false;
      clearInterval(timer);
      cancelAnimationFrame(frame);
    },
  };
}
async function runCase(options: {
  sectors: number;
  scenario: string;
  cache: string;
  path: string;
  trial: number;
}) {
  const { sectors, scenario, cache, path } = options,
    job = fixture(sectors, scenario),
    inputHash = await hash(job),
    inputState = serialized(job.state);
  const reference = computeExcavation(job),
    expectedHash = await hash(reference);
  const expectedVolume =
    job.kind === "cut"
      ? Object.values(job.state.patches).reduce(
          (sum, p) =>
            sum +
            (p.key === job.patches[0].key
              ? previewVolumeCutSummary(p, job.brush).removedVolume * -1 +
                buildVolumePatch(p).volume
              : buildVolumePatch(p).volume),
          0,
        )
      : Object.values(job.state.patches).reduce(
          (sum, p) => sum + buildVolumePatch(p).volume,
          0,
        );
  clearVolumeKernelCache();
  const worker = path === "worker" ? client() : undefined;
  const beat = heartbeat();
  try {
    if (worker)
      await worker.request({ kind: "meshes", patches: [], voids: {} }); // WASM init outside capture.
    if (cache === "warm") {
      const warm: ExcavationJob = {
        kind: "meshes",
        patches: Object.values(job.state.patches),
        voids: {},
      };
      if (worker) await worker.request(warm);
      else computeExcavation(warm);
    }
    await pause(60);
    const start = performance.now();
    let value: unknown,
      workerElapsedMs: number | null = null,
      timings: unknown = null;
    if (worker) {
      const reply = await worker.request(job);
      value = reply.value;
      workerElapsedMs = reply.elapsedMs ?? null;
      timings = reply.timings;
    } else value = computeExcavation(job);
    const end = performance.now(),
      heartbeats = beat.snapshot(start, end),
      outputHash = await hash(value);
    check(
      outputHash === expectedHash,
      "Worker/sync output differs from exact reference",
    );
    check(serialized(job.state) === inputState, "Input state mutated");
    const resultState =
      job.kind === "cut"
        ? (value as { state: ExcavationState }).state
        : (value as ExcavationState);
    check(isExcavation(resultState), "Invalid saved excavation");
    check(
      resultState.manualRemainder === 0.375 &&
        resultState.autoOrdinal.legacy === 17 &&
        serialized(resultState.autoRemainder) === serialized({ legacy: 2.25 }),
      "Legacy balances changed",
    );
    if (job.kind === "cut")
      check(
        (value as { regolith: number }).regolith === 0,
        "Automatic cut granted manual stock",
      );
    else
      check(
        serialized(resultState) === inputState,
        "Settled support restore changed save",
      );
    const volume = Object.values(resultState.patches).reduce(
      (sum, p) => sum + buildVolumePatch(p).volume,
      0,
    );
    check(
      Math.abs(volume - expectedVolume) <
        Math.max(0.001, expectedVolume * 1e-6),
      "Terrain mass changed during falling",
    );
    const events = new Set(
      Object.values(resultState.patches).flatMap((p) =>
        (p.settlements ?? []).map((e) => e.id),
      ),
    ).size;
    check(
      (scenario === "connected" && events === 0) ||
        (scenario !== "connected" && events > 0),
      "Fixture topology did not match scenario",
    );
    return {
      ...options,
      inputHash,
      outputHash,
      expectedHash,
      callOrRoundTripMs: end - start,
      workerElapsedMs,
      heartbeats,
      workerTimings: timings,
      volume,
      expectedVolume,
      events,
      validSave: true,
      legacyBalancesRetained: true,
      inputUnchanged: true,
      visibility: document.visibilityState,
    };
  } finally {
    beat.close();
    worker?.close();
    clearVolumeKernelCache();
  }
}
await initVolumeKernel();
const canvas = document.createElement("canvas"),
  gl = canvas.getContext("webgl2") || canvas.getContext("webgl"),
  debug = gl?.getExtension("WEBGL_debug_renderer_info");
const identity = {
  userAgent: navigator.userAgent,
  hardwareConcurrency: navigator.hardwareConcurrency,
  devicePixelRatio,
  visibility: document.visibilityState,
  viewport: { width: innerWidth, height: innerHeight },
  renderer: debug && gl ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
  vendor: debug && gl ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : null,
};
Object.assign(window, { terrainBenchmark: { ready: true, identity, runCase } });
