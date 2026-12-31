import { setImmediate } from 'node:timers';
import { SaveClient, type SavePort, type Validators } from '@/services/saves';
import type { ReplyFrame, RequestFrame } from '@/services/saves/protocol';
import { SaveHost } from '@/services/saves/host';

// Install fake-indexeddb/auto in the importing test. Each port owns one real
// host. A task boundary and structured clone model both message directions.
export class TestSavePort implements SavePort {
  onmessage: SavePort['onmessage'] = null;
  onmessageerror: SavePort['onmessageerror'] = null;
  onerror: SavePort['onerror'] = null;
  private readonly host: SaveHost;
  closed = false;
  constructor(validators: Validators = {}) {
    this.host = new SaveHost((reply) => this.respond(reply), validators);
  }
  postMessage(request: RequestFrame) {
    const data = structuredClone(request);
    setImmediate(() => {
      if (!this.closed) void this.host.receive(data).catch(() => this.host.fail());
    });
  }
  respond(reply: ReplyFrame) {
    const data = structuredClone(reply);
    setImmediate(() => {
      if (!this.closed) this.onmessage?.(new MessageEvent('message', { data }));
    });
  }
  terminate() {
    this.closed = true;
    void this.host.close();
  }
}

export function createTestSaveClient(validators: Validators = {}) {
  return new SaveClient(new TestSavePort(validators));
}

// Load the simulation graph only in tests that actually start a save.
export function createTestGameClient() {
  const validators: Validators = {};
  const port = new TestSavePort(validators);
  const send = port.postMessage.bind(port);
  let loaded: Promise<void> | undefined;
  port.postMessage = (frame) => {
    if (frame.kind === 'acquire' || frame.kind === 'release') return send(frame);
    loaded ??= import('@/services/saves/gameValidators').then(({ gameValidators }) => {
      Object.assign(validators, gameValidators);
    });
    void loaded.then(
      () => send(frame),
      () => port.onerror?.(new ErrorEvent('error'))
    );
  };
  return new SaveClient(port);
}
