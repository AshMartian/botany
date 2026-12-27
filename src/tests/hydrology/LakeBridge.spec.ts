import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LakeBridge } from '../../prototypes/raisedLake/bridge';
import type {
  LabSnapshot,
  LabWorkerCommand,
  LabWorkerReply,
} from '../../prototypes/raisedLake/types';

class FakeWorker {
  static last: FakeWorker;
  onmessage?: (event: MessageEvent<LabWorkerReply>) => void;
  onerror?: (event: ErrorEvent) => void;
  commands: LabWorkerCommand[] = [];
  terminated = false;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(command: LabWorkerCommand) {
    this.commands.push(command);
  }
  terminate() {
    this.terminated = true;
  }
  emit(reply: LabWorkerReply) {
    this.onmessage?.({ data: reply } as MessageEvent<LabWorkerReply>);
  }
}
function snapshot(revision = 1): LabSnapshot {
  return {
    layout: {
      width: 1,
      height: 1,
      cellSize: 2,
      gravity: 3.71,
      lake: { x: 0, z: 0 },
      basin: { x: 0, z: 0 },
      guide: [],
      base: { minX: 0, maxX: 0, minZ: 0, maxZ: 0, floor: 0 },
    },
    bed: new Float32Array([1]),
    depth: new Float32Array([2]),
    flowX: new Float32Array([0]),
    flowZ: new Float32Array([0]),
    stats: {
      time: 0,
      initialVolume: 8,
      volume: 8,
      volumeError: 0,
      lakeVolume: 8,
      basinVolume: 0,
      lakeLevel: 3,
      baseDepth: 0,
      maxDepth: 2,
      excavatedVolume: 0,
      steps: 0,
    },
    paused: true,
    speed: 1,
    revision,
    workerMs: 0.5,
    slow: false,
  };
}
const bridges: LakeBridge[] = [];
const bridge = () => {
  const instance = new LakeBridge(vi.fn(), vi.fn());
  bridges.push(instance);
  return instance;
};
beforeEach(() => vi.stubGlobal('Worker', FakeWorker));
afterEach(() => {
  bridges.splice(0).forEach((b) => b.dispose());
  vi.unstubAllGlobals();
});

describe('worker checkpoint boundaries', () => {
  it('does not accept a queued old snapshot as a restore acknowledgement', async () => {
    const current = bridge();
    const loaded = current.replace({ type: 'init', paused: true });
    let complete = false;
    void loaded.then(() => {
      complete = true;
    });
    FakeWorker.last.emit({ type: 'snapshot', snapshot: snapshot() });
    await Promise.resolve();
    expect(complete).toBe(false);
    const command = FakeWorker.last.commands[0] as Extract<LabWorkerCommand, { type: 'init' }>;
    FakeWorker.last.emit({
      type: 'snapshot',
      snapshot: snapshot(2),
      replyTo: command.requestId,
      processedCommands: command.commandId,
    });
    await loaded;
    expect(current.diagnostics().pendingCommands).toBe(0);
  });

  it('matches each exported save to its own request even with interleaved replies', async () => {
    const current = bridge();
    const first = current.export();
    const second = current.export();
    const [a, b] = FakeWorker.last.commands as Extract<LabWorkerCommand, { type: 'export' }>[];
    const save = (revision: number) => ({
      version: 1,
      savedAt: '2026-12-27T05:00:00Z',
      paused: true,
      speed: 1,
      revision,
      model: { time: revision },
    });
    FakeWorker.last.emit({ type: 'save', requestId: b.requestId, save: save(2) });
    FakeWorker.last.emit({ type: 'save', requestId: a.requestId, save: save(1) });
    expect((await first).revision).toBe(1);
    expect((await second).revision).toBe(2);
  });

  it('rejects a damaged restored world without mistaking another request for completion', async () => {
    const current = bridge();
    const restored = current.replace({ type: 'init', save: {}, paused: true });
    const rejection = expect(restored).rejects.toThrow('Damaged depth ledger');
    const command = FakeWorker.last.commands[0] as Extract<LabWorkerCommand, { type: 'init' }>;
    FakeWorker.last.emit({
      type: 'error',
      requestId: command.requestId,
      message: 'Damaged depth ledger',
      processedCommands: command.commandId,
    });
    await rejection;
    expect(current.diagnostics().pendingCommands).toBe(0);
    expect(current.diagnostics().workerErrors).toBe(1);
  });
});
