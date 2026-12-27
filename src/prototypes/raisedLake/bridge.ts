import type { LabSnapshot, LabWorkerCommand, LabWorkerReply } from './types';
import { readSavedLake, type SavedLake } from './persistence';

export class LakeBridge {
  private readonly worker: Worker;
  private sequence = 0;
  private issuedCommands = 0;
  private processedCommands = 0;
  private pending = new Map<
    number,
    {
      resolve: (save: SavedLake) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private waits = new Map<
    number,
    { resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private messages = 0;
  private errors = 0;
  private lastWorkerMs = 0;
  private maxWorkerMs = 0;
  private workerSamples: number[] = [];

  constructor(onSnapshot: (snapshot: LabSnapshot) => void, onError: (message: string) => void) {
    this.worker = new Worker(new URL('./water.worker.ts', import.meta.url), {
      type: 'module',
      name: 'Raised lake physics',
    });
    const fail = (message: string) => {
      this.errors++;
      onError(message);
      for (const item of this.waits.values()) {
        clearTimeout(item.timer);
        item.reject(new Error(message));
      }
      this.waits.clear();
    };
    this.worker.onmessage = (event: MessageEvent<LabWorkerReply>) => {
      const reply = event.data;
      this.messages++;
      if ('processedCommands' in reply && reply.processedCommands !== undefined)
        this.processedCommands = Math.max(this.processedCommands, reply.processedCommands);
      if (reply.type === 'snapshot') {
        this.lastWorkerMs = reply.snapshot.workerMs;
        this.maxWorkerMs = Math.max(this.maxWorkerMs, this.lastWorkerMs);
        if (this.workerSamples.length >= 600) this.workerSamples.shift();
        this.workerSamples.push(this.lastWorkerMs);
        onSnapshot(reply.snapshot);
        if (reply.replyTo !== undefined) {
          const wait = this.waits.get(reply.replyTo);
          if (wait) {
            clearTimeout(wait.timer);
            wait.resolve();
            this.waits.delete(reply.replyTo);
          }
        }
      } else if (reply.type === 'save') {
        const request = this.pending.get(reply.requestId);
        if (request) {
          clearTimeout(request.timer);
          this.pending.delete(reply.requestId);
          try {
            request.resolve(readSavedLake(reply.save));
          } catch (error) {
            request.reject(error instanceof Error ? error : new Error(String(error)));
          }
        }
      } else {
        if (reply.requestId !== undefined) {
          const request = this.pending.get(reply.requestId);
          if (request) {
            clearTimeout(request.timer);
            request.reject(new Error(reply.message));
            this.pending.delete(reply.requestId);
          }
          const wait = this.waits.get(reply.requestId);
          if (wait) {
            clearTimeout(wait.timer);
            wait.reject(new Error(reply.message));
            this.waits.delete(reply.requestId);
          }
        }
        this.errors++;
        onError(reply.message);
      }
    };
    this.worker.onerror = (event) => {
      fail(event.message || 'The water worker stopped. Reload the saved lab to recover.');
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error('Water worker stopped.'));
      }
      this.pending.clear();
    };
  }

  send(command: LabWorkerCommand) {
    this.worker.postMessage({ ...command, commandId: ++this.issuedCommands });
  }

  async replace(command: Extract<LabWorkerCommand, { type: 'init' | 'reset' }>) {
    const requestId = ++this.sequence;
    const result = new Promise<void>((resolve, reject) => {
      const wait = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waits.delete(requestId);
          reject(new Error('The water worker did not respond.'));
        }, 20000),
      };
      this.waits.set(requestId, wait);
    });
    this.send({ ...command, requestId });
    return result;
  }

  export(): Promise<SavedLake> {
    const requestId = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error('The water worker did not finish saving.'));
      }, 20000);
      this.pending.set(requestId, { resolve, reject, timer });
      this.send({ type: 'export', requestId });
    });
  }

  diagnostics() {
    const sorted = [...this.workerSamples].sort((a, b) => a - b);
    return {
      workerMessages: this.messages,
      pendingCommands: Math.max(0, this.issuedCommands - this.processedCommands),
      pendingRequests: this.pending.size + this.waits.size,
      workerErrors: this.errors,
      workerMs: this.lastWorkerMs,
      maxWorkerMs: this.maxWorkerMs,
      workerP95Ms: sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null,
      workerTimingScope: 'worker advance computation; excludes snapshot transfer/rendering',
      workerThrottleScope:
        'page CDP CPU throttling does not establish worker or device equivalence',
    };
  }

  dispose() {
    this.worker.terminate();
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('Lab closed.'));
    }
    for (const item of this.waits.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('Lab closed.'));
    }
    this.pending.clear();
    this.waits.clear();
  }
}
