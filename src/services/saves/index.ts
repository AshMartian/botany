import type { JoinRoom, RoomIdentity, RoomLegacy, RoomKind } from './roomProtocol';
import { RoomQueue, type RoomOwner, type RoomHydrate } from './roomClient';
export type { JoinRoom, RoomIdentity, RoomLegacy, RoomKind, RoomChange } from './roomProtocol';
export { readRoomLegacy, type RoomOwner, type RoomHydrate } from './roomClient';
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
  getAll<T = any>(validator?: string) {
    return this.request<T[]>({ op: 'getAll', store: this.store, validator });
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
  getAll<T = any>(store: string, validator?: string) {
    return this.objectStore(store).getAll<T>(validator);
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
  private generation = 0;
  get activity() {
    return this.generation;
  }
  private tail = Promise.resolve();
  private room?: RoomQueue;
  private used = false;
  private sequence = 0;
  private waiting?: (reply: ReplyFrame) => void;
  private cancel?: (reason: Error) => void;
  // Lock waits use their own control frames. A contender must not block
  // database sessions needed to finish a command already in progress.
  private lockSequence = 0;
  private readonly lockWaiters = new Map<number, (reply: ReplyFrame) => void>();
  private readonly lockTails = new Map<string, Promise<void>>();
  private readonly cancelCommands = new Set<(error: Error) => void>();
  private terminal?: Error;
  private failure?: Error;
  private readonly confirmedAborts = new WeakSet<Error>();
  private failureRevision = 0;
  private readonly actions = new Map<Promise<void>, () => void>();

  constructor(
    private readonly port: SavePort,
    private readonly timeoutMs = 60000
  ) {
    port.onmessage = ({ data }) => {
      const lockReply = this.lockWaiters.get(data?.id);
      if (lockReply) return lockReply(data);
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
    this.room?.close(this.terminal);
    for (const finish of this.actions.values()) finish();
    this.cancel?.(this.terminal);
    for (const cancel of this.cancelCommands) cancel(this.terminal);
    for (const [id, reply] of this.lockWaiters)
      reply({ id, kind: 'fatal', name: 'Error', message: this.terminal.message });
    this.waiting?.({
      id: this.sequence,
      kind: 'fatal',
      name: 'Error',
      message: this.terminal.message,
    });
    this.port.terminate();
  }

  private exchange(frame: RequestFrame, native = false): Promise<ReplyFrame> {
    if (this.terminal) return Promise.reject(this.terminal);
    return new Promise((resolve, reject) => {
      // Bounds a lost acknowledgment only. No timeout can transfer ownership:
      // terminate first and let the browser release the actual native lock.
      const timeout = setTimeout(() => this.close(), this.timeoutMs);
      this.waiting = (reply) => {
        clearTimeout(timeout);
        this.waiting = undefined;
        if (this.terminal) reject(this.terminal);
        else if (reply.kind === 'error') {
          const failure = Object.assign(Error(reply.message), { name: reply.name });
          // Only a native session can prove a local abort. Room network
          // faults, including a fetch AbortError, are never evidence of one.
          if (native && (reply.name === 'AbortError' || reply.name === 'QuotaExceededError'))
            this.confirmedAborts.add(failure);
          reject(failure);
        } else resolve(reply);
      };
      try {
        this.port.postMessage(frame);
      } catch {
        this.close();
      }
    });
  }

  private async send<T>(command: Command): Promise<T> {
    const reader = new SnapshotReader(true);
    for (const chunk of chunks(command, unwrapRecord)) {
      let reply = await this.exchange(
        { id: ++this.sequence, kind: 'input', chunk },
        command.op !== 'room'
      );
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

  // A join must be the first operation of a fresh worker. Scope cannot
  // change after any solo DB access, lock acquisition or previous join.
  async joinRoom(input: JoinRoom = {}): Promise<RoomIdentity> {
    if (this.used) throw Error('Save scope already selected.');
    this.used = true;
    this.room = new RoomQueue(
      (command) => this.send(command),
      () => this.close(),
      (error) => this.recordFailure(error)
    );
    try {
      const id = await this.send<RoomIdentity>({ op: 'room', step: 'join', input });
      this.room.joined();
      Object.freeze(id.spawn);
      return Object.freeze(id);
    } catch (error) {
      this.close();
      throw error;
    }
  }
  initializeRoom(legacy: RoomLegacy | undefined, hydrate: RoomHydrate) {
    if (!this.room) return Promise.reject(Error('Missing room.'));
    return this.room.initialize(legacy, hydrate);
  }
  withRoomOwner<T>(owner: RoomOwner, work: () => Promise<T>) {
    if (!this.room || owner.kind === 'read') return Promise.reject(Error('Invalid room owner.'));
    return this.room.owned(owner, work);
  }
  refreshRoom(reloadView = false) {
    this.generation++;
    if (!this.room) return Promise.reject(Error('Missing room.'));
    return this.room.refresh(reloadView);
  }
  get roomRevision() {
    return this.room?.revision;
  }
  // Only this outer promise acknowledges a shared action. Owned child
  // transactions are provisional until the server confirms the whole set.
  withRoomCommand<T>(
    work: (owner: RoomOwner | undefined) => Promise<T>,
    kind?: 'action'
  ): Promise<T>;
  withRoomCommand<T>(
    work: (owner: RoomOwner | undefined) => Promise<T>,
    kind: RoomKind
  ): Promise<T | undefined>;
  withRoomCommand<T>(
    work: (owner: RoomOwner | undefined) => Promise<T>,
    kind: RoomKind = 'action'
  ): Promise<T> {
    this.used = true;
    this.generation++;
    return this.room ? this.room.run(kind, work) : work(undefined);
  }
  private async session<T>(
    schema: SaveSchema,
    work: (tx: SaveTransaction) => Promise<T>,
    owner?: number
  ) {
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
      // Even a descriptor can span packets. Abort discards a partial
      // upload if traversal fails before the worker starts its session.
      await this.send({ op: 'begin', schema, owner });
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
   * behind this transaction. In rooms only the enclosing withRoomCommand
   * acknowledges durability. Use the supplied owner for all child sessions.
   */
  database(schema: SaveSchema, owner?: RoomOwner): SaveDatabase {
    this.used = true;
    return new SaveDatabase(<T>(work: (tx: SaveTransaction) => Promise<T>) => {
      if (owner) {
        if (!this.room) return Promise.reject(Error('Foreign room owner.'));
        return this.room.owned(owner, (token) => this.transaction(schema, work, token));
      }
      if (this.room)
        return this.room.run('read', (reader) => this.database(schema, reader).transaction(work));
      return this.transaction(schema, work);
    });
  }
  private transaction<T>(
    schema: SaveSchema,
    work: (tx: SaveTransaction) => Promise<T>,
    token?: number
  ) {
    this.generation++;
    const result = this.tail.then(async () => {
      if (this.terminal) throw this.terminal;
      const lost = new Promise<never>((_, reject) => {
        this.cancel = reject;
      });
      try {
        return await Promise.race([this.session(schema, work, token), lost]);
      } finally {
        this.cancel = undefined;
      }
    });
    this.tail = result.then(
      () => undefined,
      (error) => {
        this.recordFailure(error);
      }
    );
    return result;
  }

  private control(kind: 'acquire' | 'release', name: string) {
    if (this.terminal) return Promise.reject(this.terminal);
    const id = --this.lockSequence;
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => this.close(), this.timeoutMs);
      this.lockWaiters.set(id, (reply) => {
        clearTimeout(timeout);
        this.lockWaiters.delete(id);
        if (this.terminal) reject(this.terminal);
        else if (reply.kind === (kind === 'acquire' ? 'acquired' : 'released')) resolve();
        else if (kind === 'acquire' && reply.kind === 'error') reject(Error(reply.message));
        else {
          this.close();
          reject(this.terminal);
        }
      });
      try {
        this.port.postMessage({ id, kind, name });
      } catch {
        this.close();
      }
    });
  }

  /** Serialize commands across clients, allowing independently durable sessions
   * inside work. Take construction before inventory. Never reenter a held name. */
  withCommand<T>(name: string, work: () => Promise<T>, owner?: RoomOwner): Promise<T> {
    this.used = true;
    if (this.room) {
      if (!owner || owner.kind === 'read')
        return Promise.reject(Error('Missing room command owner.'));
      return this.room.owned(owner, () => this.lock(name, work));
    }
    if (owner) return Promise.reject(Error('Foreign room owner.'));
    return this.lock(name, work);
  }
  private lock<T>(name: string, work: () => Promise<T>) {
    this.generation++;
    if (!name || name.length > 128) return Promise.reject(Error('Invalid command lock.'));
    const previous = this.lockTails.get(name) ?? Promise.resolve();
    const result = previous.then(async () => {
      await this.control('acquire', name);
      if (this.terminal) throw this.terminal;
      let cancel!: (error: Error) => void;
      const lost = new Promise<never>((_, reject) => {
        cancel = reject;
      });
      this.cancelCommands.add(cancel);
      try {
        return await Promise.race([work(), lost]);
      } finally {
        this.cancelCommands.delete(cancel);
        await this.control('release', name);
      }
    });
    const tail = result.then(
      () => undefined,
      (error) => {
        this.recordFailure(error);
      }
    );
    this.lockTails.set(name, tail);
    void tail.then(() => {
      if (this.lockTails.get(name) === tail) this.lockTails.delete(name);
    });
    return result;
  }

  private recordFailure(error: unknown) {
    this.failureRevision++;
    // A recoverable failure must never mask a newer, unrecoverable one.
    if (
      !this.failure ||
      this.confirmedAborts.has(this.failure) ||
      this.room?.recoveredRejection(this.failure)
    )
      this.failure = error instanceof Error ? error : Error('Save failed.');
  }

  // Register before an async action starts. Its success hook may enqueue
  // further writes after the action's own command lock has been released.
  trackAction() {
    this.generation++;
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.actions.set(pending, finish);
    return () => {
      this.actions.delete(pending);
      finish();
    };
  }

  async flush() {
    while (!this.terminal) {
      const tail = this.tail;
      const room = this.room?.tail;
      await Promise.all([tail, room, ...this.lockTails.values(), ...this.actions.keys()]);
      if (
        room === this.room?.tail &&
        tail === this.tail &&
        !this.lockTails.size &&
        !this.actions.size
      )
        break;
    }
    if (this.terminal || this.failure) throw this.terminal ?? this.failure;
  }

  // Capture only the exact, confirmed failure observed by a failed checkpoint.
  // A successful explicit retry may acknowledge it, never a newer failure.
  checkpointRetry() {
    const revision = this.failureRevision;
    const actions = this.room?.acknowledgedActions ?? 0;
    return () => {
      if (
        !this.terminal &&
        revision === this.failureRevision &&
        this.failure &&
        (this.confirmedAborts.has(this.failure) ||
          (this.room?.recoveredRejection(this.failure) && this.room.acknowledgedActions > actions))
      )
        this.acknowledgeFailure();
    };
  }

  isConfirmedAbort(error: unknown) {
    return error instanceof Error && this.confirmedAborts.has(error);
  }

  get unavailable() {
    return !!this.terminal;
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
