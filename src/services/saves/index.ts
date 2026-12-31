import { toRaw } from 'vue';
import { chunks, SnapshotReader } from './snapshot';
import type { Command, Operation, ReplyFrame, RequestFrame, SaveSchema, SaveKey } from './protocol';

export type { SaveSchema, SaveKey, Validators } from './protocol';

export interface SavePort {
  onmessage: ((event: MessageEvent<ReplyFrame>) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(frame: RequestFrame): void;
  terminate(): void;
}

function unwrapRecord(value: object) {
  // Vue follows this property recursively even on plain records. Its own
  // proxy hook is virtual, so an actual field would silently replace data.
  if ('__v_raw' in value) throw Error('Ambiguous __v_raw save property.');
  return toRaw(value);
}

type Request = <T>(command: Operation) => Promise<T>;

export class SaveObjectStore {
  constructor(
    private readonly store: string,
    private readonly request: Request
  ) {}
  get<T = any>(key: SaveKey, validator?: string) {
    return this.request<T | undefined>({ op: 'get', store: this.store, key, validator });
  }
  getAll<T = any>() {
    return this.request<T[]>({ op: 'getAll', store: this.store });
  }
  getAllKeys() {
    return this.request<SaveKey[]>({ op: 'getAllKeys', store: this.store });
  }
  put(value: unknown, key?: SaveKey, validator?: string) {
    return this.request<SaveKey>({ op: 'put', store: this.store, value, key, validator });
  }
  add(value: unknown, key?: SaveKey, validator?: string) {
    return this.request<SaveKey>({ op: 'add', store: this.store, value, key, validator });
  }
  delete(key: SaveKey) {
    return this.request<void>({ op: 'delete', store: this.store, key });
  }
  clear() {
    return this.request<void>({ op: 'clear', store: this.store });
  }
}

export class SaveTransaction {
  constructor(readonly request: Request) {}
  objectStore(name: string) {
    return new SaveObjectStore(name, this.request);
  }
  readJSON<T = any>(key: string, validator?: string) {
    return this.request<T | undefined>({ op: 'readJSON', key, validator });
  }
  saveJSON(key: string, value: unknown, validator?: string) {
    return this.request<void>({ op: 'saveJSON', key, value, validator });
  }
  importJSON<T = any>(key: string, value: string, validator?: string) {
    return this.request<T>({ op: 'importJSON', key, value, validator });
  }
  deleteJSON(key: string) {
    return this.request<void>({ op: 'deleteJSON', key });
  }
}

type Transaction = <T>(work: (tx: SaveTransaction) => Promise<T>) => Promise<T>;

export class SaveDatabase extends SaveTransaction {
  constructor(readonly transaction: Transaction) {
    super(<T>(command: Operation) => transaction((tx) => tx.request<T>(command)));
  }
  get<T = any>(store: string, key: SaveKey, validator?: string) {
    return this.objectStore(store).get<T>(key, validator);
  }
  getAll<T = any>(store: string) {
    return this.objectStore(store).getAll<T>();
  }
  getAllKeys(store: string) {
    return this.objectStore(store).getAllKeys();
  }
  put(store: string, value: unknown, key?: SaveKey, validator?: string) {
    return this.objectStore(store).put(value, key, validator);
  }
  add(store: string, value: unknown, key?: SaveKey, validator?: string) {
    return this.objectStore(store).add(value, key, validator);
  }
  delete(store: string, key: SaveKey) {
    return this.objectStore(store).delete(key);
  }
  clear(store: string) {
    return this.objectStore(store).clear();
  }
}

export class SaveClient {
  private tail = Promise.resolve();
  private sequence = 0;
  private waiting?: (reply: ReplyFrame) => void;
  private cancel?: (reason: Error) => void;
  private terminal?: Error;
  private failure?: Error;

  constructor(
    private readonly port: SavePort,
    private readonly timeoutMs = 60000
  ) {
    port.onmessage = ({ data }) => {
      if (!this.waiting || data?.id !== this.sequence || data.kind === 'fatal') {
        this.close();
        return;
      }
      this.waiting(data);
    };
    port.onerror = port.onmessageerror = () => this.close();
  }

  close() {
    if (this.terminal) return;
    this.terminal = Error('Save worker unavailable. Reload saved state before continuing.');
    this.cancel?.(this.terminal);
    this.waiting?.({
      id: this.sequence,
      kind: 'fatal',
      name: 'Error',
      message: this.terminal.message,
    });
    this.port.terminate();
  }

  private exchange(frame: RequestFrame): Promise<ReplyFrame> {
    if (this.terminal) return Promise.reject(this.terminal);
    return new Promise((resolve, reject) => {
      // Bounds a lost acknowledgment only. No timeout can transfer ownership:
      // terminate first and let the browser release the actual native lock.
      const timeout = setTimeout(() => this.close(), this.timeoutMs);
      this.waiting = (reply) => {
        clearTimeout(timeout);
        this.waiting = undefined;
        if (this.terminal) reject(this.terminal);
        else if (reply.kind === 'error')
          reject(Object.assign(Error(reply.message), { name: reply.name }));
        else resolve(reply);
      };
      try {
        this.port.postMessage(frame);
      } catch {
        this.close();
      }
    });
  }

  private async send<T>(command: Command): Promise<T> {
    const reader = new SnapshotReader();
    for (const chunk of chunks(command, unwrapRecord)) {
      let reply = await this.exchange({ id: ++this.sequence, kind: 'input', chunk });
      if (!chunk.last && reply.kind === 'ack') continue;
      while (chunk.last && reply.kind === 'output') {
        let value: unknown;
        try {
          value = reader.append(reply.chunk);
        } catch {
          // A malformed response could conceal a completed commit.
          this.close();
          throw this.terminal;
        }
        if (reply.chunk.last) return value as T;
        reply = await this.exchange({ id: ++this.sequence, kind: 'pull' });
      }
      break;
    }
    this.close();
    throw this.terminal;
  }

  private async session<T>(schema: SaveSchema, work: (tx: SaveTransaction) => Promise<T>) {
    await this.send({ op: 'begin', schema });
    let open = true;
    let pending: Promise<unknown> = Promise.resolve();
    const tx = new SaveTransaction(<U>(command: Operation) => {
      if (!open) return Promise.reject(Error('Save transaction already ended.'));
      // Promise.all and fire-and-forget requests still run in issue order.
      const result = pending.then(() => this.send<U>(command));
      pending = result;
      void pending.catch(() => undefined);
      return result;
    });
    try {
      const value = await work(tx);
      open = false;
      await pending;
      if ((await this.send({ op: 'commit' })) !== 'committed') {
        this.close();
        throw this.terminal;
      }
      return value;
    } catch (error) {
      open = false;
      await pending.catch(() => undefined);
      await this.exchange({ id: ++this.sequence, kind: 'abort' });
      throw error;
    }
  }

  /**
   * Snapshot inputs are traversed cooperatively. Use owned drafts, or a
   * revision guard that throws inside the transaction if the live input
   * changed while staging. Keep inputs stable until their request resolves.
   * Inside work, issue all operations on tx. Another database call queues
   * behind this transaction. Only its outer promise acknowledges durability.
   */
  database(schema: SaveSchema) {
    return new SaveDatabase(<T>(work: (tx: SaveTransaction) => Promise<T>) => {
      const result = this.tail.then(async () => {
        if (this.terminal) throw this.terminal;
        const lost = new Promise<never>((_, reject) => {
          this.cancel = reject;
        });
        try {
          return await Promise.race([this.session(schema, work), lost]);
        } finally {
          this.cancel = undefined;
        }
      });
      this.tail = result.then(
        () => undefined,
        (error) => {
          this.failure ??= error instanceof Error ? error : Error('Save failed.');
        }
      );
      return result;
    });
  }

  async flush() {
    await this.tail;
    if (this.terminal || this.failure) throw this.terminal ?? this.failure;
  }

  // Consumers may clear a known failure after recovery. A dead worker always
  // requires a new client and hydration, even if its last commit succeeded.
  acknowledgeFailure() {
    this.failure = undefined;
  }
}

export function createSaveClient() {
  return new SaveClient(
    new Worker(new URL('./save.worker.ts', import.meta.url), { type: 'module' })
  );
}
