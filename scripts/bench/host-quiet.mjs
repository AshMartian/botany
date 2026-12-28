import os from 'node:os';
import path from 'node:path';
import { open, readFile, readdir, stat, unlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const HOST_QUIET_POLICY = Object.freeze({
  intervalMs: 1000,
  maxGapMs: 1500,
  scanTimeoutMs: 1500,
  preflightSamples: 2,
  maxProcesses: 8192,
  maxSamples: 7200,
  maxProcessRows: 4096,
});
const kinds = new Set(['build', 'test', 'compiler', 'browser', 'profile', 'automation', 'encoder']);
const limitations = [
  'Sampled same-user Linux processes; short jobs between polls may escape detection.',
  'Other users, GPU-only activity and unrecognized workloads are not isolated or normalized.',
  'CPU percent is per core (100% is one core); first-seen process CPU is unavailable.',
];
const exited = (error) => ['ENOENT', 'ESRCH'].includes(error?.code);
const identity = (p) => `${p.pid}:${p.startTime}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Same cooperative lock contract as benchmark-game.mjs. Never reclaim another lock. */
export async function acquireBenchmarkHostLock({
  directory = os.tmpdir(),
  uid = process.getuid(),
  pid = process.pid,
} = {}) {
  const file = path.join(directory, `terraform-benchmark-${uid}.lock`);
  let handle;
  try {
    handle = await open(file, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw Error(
        'Another benchmark lock exists; verify its owner has exited before any manual removal.'
      );
    throw error;
  }
  const value = JSON.stringify({ pid, startedAt: new Date().toISOString() });
  const owned = await handle.stat();
  try {
    await handle.writeFile(value);
  } catch (error) {
    await handle.close();
    // Do not unlink a path another owner may have replaced during a failed write.
    const current = await stat(file).catch(() => null);
    const content = await readFile(file, 'utf8').catch(() => null);
    if (
      current?.ino === owned.ino &&
      current.dev === owned.dev &&
      (content === '' || content === value)
    )
      await unlink(file).catch(() => undefined);
    throw error;
  }
  await handle.close();
  let released = false;
  return async () => {
    if (released) return true;
    try {
      const current = await stat(file);
      if (
        current.ino !== owned.ino ||
        current.dev !== owned.dev ||
        (await readFile(file, 'utf8')) !== value
      )
        return false;
      await unlink(file);
      released = true;
      return true;
    } catch {
      return false;
    }
  };
}

/** Arguments are classification input only: they never leave this function. */
export function classifyHostProcess(argv, comm = '') {
  const executable = path.basename(argv[0] ?? comm).toLowerCase();
  const text = argv.join(' ').toLowerCase();
  if (
    /^(?:chromium(?:-browser)?|chrome(?:-headless-shell)?|headless_shell|firefox)$/.test(executable)
  )
    return 'browser';
  if (/^(ffmpeg|handbrakecli|x264|x265)$/.test(executable)) return 'encoder';
  if (/^(rustc|cargo|gcc|g\+\+|cc1|cc1plus|clang(?:\+\+)?|esbuild|ninja|make)$/.test(executable))
    return 'compiler';
  if (/\b(vitest|jest|mocha|pytest|playwright)(?:\b|\/)|node(?:js)?\s+--test\b/.test(text))
    return 'test';
  if (
    /\b(puppeteer|selenium)\b|(?:^|\/)(?:capture|screenshot|replay)(?:[-_][^\s/]*)?\.(?:[cm]?js|ts)\b/.test(
      text
    )
  )
    return 'automation';
  if (/(?:^|\/)(?:profile|benchmark|playtest)(?:[-_][^\s/]*)?\.(?:[cm]?js|ts)\b/.test(text))
    return 'profile';
  if (
    /\b(?:vite|rollup|webpack|tsc)\b|\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:build|dev|bench|test)\b|(?:^|\/)publish\.sh\b/.test(
      text
    )
  )
    return 'build';
  return null;
}

export function parseProcStat(text) {
  const close = text.lastIndexOf(')'),
    openAt = text.indexOf('(');
  const fields = text
    .slice(close + 2)
    .trim()
    .split(/\s+/);
  const result = {
    pid: Number(text.slice(0, openAt).trim()),
    ppid: Number(fields[1]),
    startTime: Number(fields[19]),
    cpuTicks: Number(fields[11]) + Number(fields[12]),
    comm: text.slice(openAt + 1, close),
  };
  if (
    close < openAt ||
    ![result.pid, result.ppid, result.startTime, result.cpuTicks].every(Number.isSafeInteger)
  )
    throw Error('Invalid process counters');
  return result;
}
let clockTicks;
async function ticksPerSecond() {
  if (!clockTicks)
    clockTicks = promisify(execFile)('getconf', ['CLK_TCK'], { timeout: 1000 }).then(
      ({ stdout }) => {
        const value = Number(stdout.trim());
        if (!Number.isInteger(value) || value < 1 || value > 100000)
          throw Error('Invalid process clock');
        return value;
      }
    );
  return clockTicks;
}

/** Bounded /proc reads; no argv, environment, comm or filesystem paths in the result. */
export async function scanHostProcesses({ procRoot = '/proc', uid = process.getuid(), hz } = {}) {
  const names = (await readdir(procRoot)).filter((name) => /^\d+$/.test(name));
  if (names.length > HOST_QUIET_POLICY.maxProcesses) throw Error('Process scan budget exceeded');
  const processes = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(16, names.length) }, async () => {
      const buffer = Buffer.alloc(32768);
      while (cursor < names.length) {
        const name = names[cursor++],
          folder = path.join(procRoot, name);
        let handle;
        try {
          if ((await stat(folder)).uid !== uid) continue;
          const counters = parseProcStat(await readFile(path.join(folder, 'stat'), 'utf8'));
          handle = await open(path.join(folder, 'cmdline'), 'r');
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
          if (bytesRead === buffer.length) throw Error('Process classification budget exceeded');
          const argv = buffer.subarray(0, bytesRead).toString('utf8').split('\0').filter(Boolean);
          const kind = classifyHostProcess(argv, counters.comm);
          const current = parseProcStat(await readFile(path.join(folder, 'stat'), 'utf8'));
          if (current.startTime === counters.startTime)
            processes.push({
              pid: current.pid,
              ppid: current.ppid,
              startTime: current.startTime,
              cpuTicks: current.cpuTicks,
              kind,
            });
        } catch (error) {
          if (!exited(error)) throw error;
        } finally {
          await handle?.close();
        }
      }
    })
  );
  return { hz: hz ?? (await ticksPerSecond()), processes };
}

export class HostQuietMonitor {
  constructor({
    scan = scanHostProcesses,
    now = Date.now,
    wait = sleep,
    schedule = setTimeout,
    cancel = clearTimeout,
    pid = process.pid,
  } = {}) {
    Object.assign(this, { scan, now, wait, schedule, cancel, pid });
    this.samples = [];
    this.findings = [];
    this.previous = new Map();
    this.owned = new Set();
    this.lastTime = null;
    this.timer = null;
    this.running = false;
    this.inflight = null;
    this.rows = 0;
    this.preflightCleanSamples = 0;
    this.finished = false;
    this.finishing = false;
    this.scanFailed = false;
    this.timerEpoch = 0;
    this.paused = 0;
    this.boundary = Promise.resolve();
    this.closures = [];
  }
  get valid() {
    return this.findings.length === 0 && this.preflightCleanSamples === 2;
  }
  time() {
    return this.now();
  }
  fail(code) {
    if (!this.findings.includes(code)) this.findings.push(code);
  }
  async poll() {
    if (this.finished || this.scanFailed) return null;
    if (this.inflight) return this.inflight;
    const time = this.now();
    if (
      this.lastTime !== null &&
      (time <= this.lastTime || time - this.lastTime > HOST_QUIET_POLICY.maxGapMs)
    )
      this.fail('MISSED_POLL');
    if (this.samples.length >= HOST_QUIET_POLICY.maxSamples) {
      this.fail('EVIDENCE_BUDGET');
      return;
    }
    const pending = this.readSample(time);
    this.inflight = pending;
    try {
      return await pending;
    } finally {
      if (this.inflight === pending) this.inflight = null;
    }
  }
  async readSample(time) {
    let timeout;
    try {
      const snapshot = await Promise.race([
        this.scan(),
        new Promise((_, reject) => {
          timeout = setTimeout(
            () => reject(Error('Scan deadline')),
            HOST_QUIET_POLICY.scanTimeoutMs
          );
        }),
      ]);
      const { processes, hz } = snapshot;
      if (
        !Array.isArray(processes) ||
        processes.length > HOST_QUIET_POLICY.maxProcesses ||
        !Number.isFinite(hz) ||
        hz <= 0
      )
        throw Error('Invalid scan');
      const byPid = new Map(processes.map((p) => [p.pid, p]));
      if (!byPid.has(this.pid)) throw Error('Runner identity unavailable');
      const descendants = new Set([this.pid]),
        ancestors = new Set(),
        children = new Map();
      let parent = byPid.get(this.pid);
      while (parent && !ancestors.has(parent.pid)) {
        ancestors.add(parent.pid);
        parent = byPid.get(parent.ppid);
      }
      for (const p of processes) {
        if (this.owned.has(identity(p))) descendants.add(p.pid);
        const group = children.get(p.ppid) ?? [];
        group.push(p.pid);
        children.set(p.ppid, group);
      }
      const queue = [...descendants];
      for (let i = 0; i < queue.length; i++)
        for (const child of children.get(queue[i]) ?? [])
          if (!descendants.has(child)) {
            descendants.add(child);
            queue.push(child);
          }
      for (const p of processes) if (descendants.has(p.pid)) this.owned.add(identity(p));
      if (this.owned.size > HOST_QUIET_POLICY.maxProcesses * 2) throw Error('Ownership budget');
      const rows = [];
      for (const p of processes) {
        if (
          ![p.pid, p.ppid, p.startTime, p.cpuTicks].every(Number.isSafeInteger) ||
          p.cpuTicks < 0 ||
          (p.kind !== null && !kinds.has(p.kind))
        )
          throw Error('Invalid counters');
        if (descendants.has(p.pid) || ancestors.has(p.pid) || !p.kind) continue;
        const prior = this.previous.get(identity(p));
        if (prior && p.cpuTicks < prior.cpuTicks) throw Error('Process counter decreased');
        const cpuPercent =
          prior && this.lastTime !== null && time > this.lastTime
            ? Math.max(
                0,
                ((p.cpuTicks - prior.cpuTicks) / hz / ((time - this.lastTime) / 1000)) * 100
              )
            : null;
        if (this.rows + rows.length < HOST_QUIET_POLICY.maxProcessRows)
          rows.push({ pid: p.pid, kind: p.kind, cpuPercent });
        else this.fail('EVIDENCE_BUDGET');
        this.fail('EXTERNAL_JOB');
      }
      this.previous = new Map(processes.map((p) => [identity(p), p]));
      this.rows += rows.length;
      this.samples.push({ time, processes: rows });
      this.lastTime = time;
      return snapshot;
    } catch {
      this.scanFailed = true;
      this.fail('PROCESS_SCAN_FAILED');
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }
  async start() {
    await this.poll();
    const firstClean = this.findings.length === 0;
    await this.wait(HOST_QUIET_POLICY.intervalMs);
    await this.poll();
    this.preflightCleanSamples = firstClean && !this.findings.length ? 2 : 0;
    this.running = true;
    this.arm();
    return this.valid;
  }
  arm() {
    if (!this.running || !this.valid || this.paused || this.timer !== null) return;
    const delay = Math.max(0, HOST_QUIET_POLICY.intervalMs - (this.now() - this.lastTime));
    const epoch = ++this.timerEpoch;
    this.timer = this.schedule(async () => {
      if (epoch !== this.timerEpoch || !this.running || this.paused) return;
      this.timer = null;
      await this.poll();
      this.arm();
    }, delay);
  }
  freshPoll() {
    const operation = this.boundary.then(async () => {
      if (this.finishing || this.finished || this.scanFailed) return null;
      this.paused++;
      this.timerEpoch++;
      this.cancel(this.timer);
      this.timer = null;
      try {
        await this.inflight;
        if (this.scanFailed) return null;
        if (this.lastTime !== null && this.now() <= this.lastTime) await this.wait(1);
        return await this.poll();
      } finally {
        this.paused--;
        this.arm();
      }
    });
    this.boundary = operation.then(
      () => undefined,
      () => undefined
    );
    return operation;
  }
  async verifyTrialClosed() {
    const snapshot = await this.freshPoll();
    const time = this.lastTime ?? this.now();
    const alive =
      snapshot?.processes.filter((p) => p.pid !== this.pid && this.owned.has(identity(p))) ?? [];
    const closed = !!snapshot && alive.length === 0;
    if (!closed) this.fail(snapshot ? 'OWNED_PROCESSES_REMAIN' : 'PROCESS_CLOSURE_UNVERIFIED');
    const remaining = HOST_QUIET_POLICY.maxProcessRows - this.rows;
    if (alive.length > remaining) this.fail('EVIDENCE_BUDGET');
    const processes = alive
      .slice(0, remaining)
      .map((p) => ({ pid: p.pid, kind: p.kind ?? 'automation', cpuPercent: null }));
    this.rows += processes.length;
    if (this.closures.length < HOST_QUIET_POLICY.maxSamples)
      this.closures.push({ time, closed, processes });
    else this.fail('EVIDENCE_BUDGET');
    if (closed)
      this.owned = new Set([identity(snapshot.processes.find((p) => p.pid === this.pid))]);
    return { closed, time };
  }
  async finish() {
    if (!this.finishPromise)
      this.finishPromise = (async () => {
        this.finishing = true;
        this.running = false;
        this.timerEpoch++;
        this.cancel(this.timer);
        this.timer = null;
        await this.boundary;
        await this.inflight;
        if (this.lastTime === null || this.now() > this.lastTime) await this.poll();
        this.finished = true;
      })();
    await this.finishPromise;
    return {
      schema: 'host-quiet-v1',
      valid: this.valid,
      policy: HOST_QUIET_POLICY,
      preflightCleanSamples: this.preflightCleanSamples,
      findings: [...this.findings],
      samples: this.samples.map((sample) => ({
        time: sample.time,
        processes: sample.processes.map((p) => ({ ...p })),
      })),
      closures: this.closures.map((c) => ({ ...c, processes: c.processes.map((p) => ({ ...p })) })),
      limitations: [...limitations],
    };
  }
}

/** Evidence is required; a caller-supplied success flag alone cannot qualify a pair. */
export function validHostQuietEvidence(proof, windows = []) {
  if (
    !proof ||
    proof.schema !== 'host-quiet-v1' ||
    proof.valid !== true ||
    proof.lock?.acquired !== true ||
    proof.lock?.released !== true ||
    proof.preflightCleanSamples !== 2 ||
    !Array.isArray(proof.findings) ||
    proof.findings.length ||
    !Array.isArray(proof.samples) ||
    proof.samples.length < 2 ||
    proof.samples.length > HOST_QUIET_POLICY.maxSamples ||
    !Array.isArray(proof.closures) ||
    proof.closures.length !== windows.length ||
    !proof.policy ||
    Object.keys(proof.policy).length !== Object.keys(HOST_QUIET_POLICY).length ||
    Object.entries(HOST_QUIET_POLICY).some(([key, value]) => proof.policy[key] !== value)
  )
    return false;
  let previous;
  for (const sample of proof.samples) {
    if (
      !Number.isFinite(sample?.time) ||
      !Array.isArray(sample.processes) ||
      sample.processes.length ||
      (previous !== undefined &&
        (sample.time <= previous || sample.time - previous > HOST_QUIET_POLICY.maxGapMs))
    )
      return false;
    previous = sample.time;
  }
  const begin = proof.samples[0].time,
    end = proof.samples.at(-1).time;
  if (proof.samples[1].time - begin < HOST_QUIET_POLICY.intervalMs) return false;
  return windows.every(
    (w, index) =>
      w &&
      Number.isFinite(w.start) &&
      Number.isFinite(w.end) &&
      w.start >= proof.samples[1].time &&
      w.end >= w.start &&
      w.end <= end &&
      proof.closures[index]?.closed === true &&
      Array.isArray(proof.closures[index].processes) &&
      !proof.closures[index].processes.length &&
      proof.closures[index].time >= w.start &&
      proof.closures[index].time <= w.end &&
      proof.samples.some((sample) => sample.time === proof.closures[index].time)
  );
}
