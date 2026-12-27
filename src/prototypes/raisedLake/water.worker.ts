/// <reference lib="webworker" />
import { HydroModel } from './HydroModel';
import { readSavedLake, type SavedLake } from './persistence';
import type { LabWorkerCommand, LabWorkerReply, LabSnapshot } from './types';

const scope = self as unknown as DedicatedWorkerGlobalScope;
let model: HydroModel | undefined;
let paused = true;
let speed: 1 | 2 | 4 = 1;
let revision = 0;
let previous = performance.now();
let lastPublish = -Infinity;
let dirty = false;
let workerMs = 0;
let slow = false;
let processedCommands = 0;

function send(reply: LabWorkerReply, transfers: Transferable[] = []) {
  scope.postMessage(reply, transfers);
}

function publish(replyTo?: number) {
  if (!model) return;
  const data = model.snapshot();
  const snapshot: LabSnapshot = { ...data, paused, speed, revision, workerMs, slow };
  send({ type: 'snapshot', snapshot, replyTo, processedCommands }, [
    data.bed.buffer,
    data.depth.buffer,
    data.flowX.buffer,
    data.flowZ.buffer,
  ]);
  lastPublish = performance.now();
  dirty = false;
}

scope.onmessage = (event: MessageEvent<LabWorkerCommand>) => {
  const message = event.data;
  if (Number.isSafeInteger(message.commandId))
    processedCommands = Math.max(processedCommands, message.commandId!);
  try {
    switch (message.type) {
      case 'init': {
        const saved = message.save === undefined ? undefined : readSavedLake(message.save);
        // Validate into a candidate before replacing a working world.
        const candidate = saved ? HydroModel.restore(saved.model) : HydroModel.create();
        model = candidate;
        paused = message.paused; // Loads deliberately start paused; no offline catch-up.
        speed = saved?.speed ?? 1;
        previous = performance.now();
        revision++;
        publish(message.requestId);
        break;
      }
      case 'reset':
        model = HydroModel.create();
        paused = message.paused;
        speed = 1;
        previous = performance.now();
        revision++;
        publish(message.requestId);
        break;
      case 'dig':
        if (!model) throw new Error('The lake is still loading.');
        if (model.dig(message.dig)) {
          revision++;
          dirty = true;
        }
        break;
      case 'pause':
        paused = message.paused;
        slow = false;
        previous = performance.now();
        publish();
        break;
      case 'speed':
        if (![1, 2, 4].includes(message.speed)) throw new Error('Invalid simulation speed.');
        speed = message.speed;
        previous = performance.now();
        publish();
        break;
      case 'export': {
        if (!model) throw new Error('No lake is available to save.');
        const serialized = model.serialize();
        // A failed computation must never overwrite the last valid checkpoint.
        HydroModel.restore(serialized);
        const save: SavedLake = {
          version: 1,
          savedAt: new Date().toISOString(),
          model: serialized,
          paused,
          speed,
          revision,
        };
        send({ type: 'save', requestId: message.requestId, save });
        // A save and its displayed snapshot describe the same scheduler boundary.
        publish();
        break;
      }
      default:
        throw new Error('Unknown lake command.');
    }
  } catch (error) {
    send({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
      requestId: 'requestId' in message ? message.requestId : undefined,
      processedCommands,
    });
  }
};

// CPU work is bounded per tick. Under sustained overload simulation slows; it never
// skips water transfers or accumulates an unbounded offline/catch-up work queue.
setInterval(() => {
  const now = performance.now();
  const elapsed = Math.max(0, (now - previous) / 1000);
  previous = now;
  if (!model) return;
  const start = performance.now();
  if (!paused) {
    try {
      const requested = elapsed * speed;
      const advanced = model.advance(Math.min(requested, 0.2), 48);
      slow = advanced + 0.002 < requested;
      if (advanced > 0) {
        revision++;
        dirty = true;
      }
    } catch (error) {
      paused = true;
      send({
        type: 'error',
        message: `Simulation paused: ${error instanceof Error ? error.message : String(error)}`,
      });
      dirty = true;
    }
  }
  workerMs = performance.now() - start;
  if (dirty && now - lastPublish >= 100) publish();
}, 50);
