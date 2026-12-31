import type {
  RoomIdentity,
  RoomLegacy,
  RoomKind,
  RoomRequest,
  RoomChange,
  RoomMode,
} from './roomProtocol';

// Only run at bootstrap, before saving a new credential. The old unscoped
// preferences and solo migration are never consulted by a room.
export function readRoomLegacy(id: RoomIdentity, storage: Storage): RoomLegacy | undefined {
  const prefix = 'terraform-room-' + id.code + ':';
  if (
    storage.getItem('terraform-shared-session-' + id.code) !== id.token ||
    storage.getItem(prefix + 'terraform_together_player_id') !== id.playerId
  )
    return;
  return {
    playerId: id.playerId,
    token: id.token,
    ship: storage.getItem(prefix + 'terraform-personal-starship-v1'),
    position: storage.getItem(prefix + 'playerGlobalPosition'),
    navigation: storage.getItem(prefix + 'terraform-navigation-v1'),
  };
}

export interface RoomOwner {
  readonly kind: RoomKind | 'read';
  run<T>(work: () => Promise<T>): Promise<T>;
  fail(error: unknown): void;
  /** Publish synchronous effects only after the exact SQL receipt. */
  afterCommit(publish: () => void): void;
}
export type RoomHydrate = (change: RoomChange, owner: RoomOwner) => Promise<void>;

class Capability implements RoomOwner {
  private open = true;
  private error?: Error;
  private readonly children = new Set<Promise<void>>();
  constructor(
    readonly kind: RoomOwner['kind'],
    private readonly effects?: (() => void)[]
  ) {}
  afterCommit(publish: () => void) {
    if (!this.open || !this.effects) throw Error('Expired or read-only room command.');
    this.effects.push(publish);
  }
  fail(error: unknown) {
    this.error ??= error instanceof Error ? error : Error('Room command failed.');
  }
  run<T>(work: () => Promise<T>): Promise<T> {
    if (!this.open) return Promise.reject(Error('Expired room owner.'));
    const result = Promise.resolve().then(work);
    const child = result.then(
      () => undefined,
      (error) => this.fail(error)
    );
    this.children.add(child);
    void child.then(() => this.children.delete(child));
    return result;
  }
  async settle() {
    while (this.children.size) await Promise.all(this.children);
    this.open = false;
    if (this.error) throw this.error;
  }
  revoke() {
    this.open = false;
  }
}

type Send = <T>(command: RoomRequest) => Promise<T>;

// Serializes room roots. A capability is live for exactly one callback
// and its registered descendants, never for a later command or hydration.
export class RoomQueue {
  private current?: Capability;
  private token = 0;
  private hydrate?: RoomHydrate;
  private serial = Promise.resolve();
  private connected = false;
  private closed = false;
  private cancel?: (error: Error) => void;
  private saved = 0;
  private successfulActions = 0;
  private readonly recovered = new WeakSet<Error>();
  get acknowledgedActions() {
    return this.successfulActions;
  }
  recoveredRejection(error: Error) {
    return this.recovered.has(error);
  }
  constructor(
    private send: Send,
    private fatal: () => void,
    private recordFailure: (error: unknown) => void
  ) {}
  joined() {
    this.connected = true;
  }
  get tail() {
    return this.serial;
  }
  get revision() {
    return this.saved;
  }
  close(error: Error) {
    this.closed = true;
    this.current?.revoke();
    this.cancel?.(error);
  }
  owned<T>(owner: RoomOwner, work: (token: number) => Promise<T>) {
    if (owner !== this.current || this.closed) return Promise.reject(Error('Invalid room owner.'));
    return owner.run(() => work(this.token));
  }
  private async callback<T>(
    kind: RoomOwner['kind'],
    work: (owner: RoomOwner) => Promise<T>,
    effects?: (() => void)[]
  ) {
    const owner = (this.current = new Capability(kind, effects));
    try {
      return await owner.run(() => work(owner));
    } finally {
      try {
        await owner.settle();
      } finally {
        this.current = undefined;
      }
    }
  }
  private async publish(change: RoomChange) {
    if (
      !change ||
      !Number.isSafeInteger(change.revision) ||
      change.revision < this.saved ||
      typeof change.reset !== 'boolean' ||
      !Array.isArray(change.stores) ||
      !Array.isArray(change.terrainKeys)
    )
      throw Error('Invalid colony acknowledgement.');
    const hydrate = this.hydrate;
    if (!hydrate) throw Error('Missing room hydration.');
    if (change.reset || change.stores.length)
      await this.callback('read', (owner) => hydrate(change, owner));
    this.saved = change.revision;
  }
  private async root<T>(
    mode: RoomMode,
    work?: (owner: RoomOwner) => Promise<T>,
    legacy?: RoomLegacy,
    reloadView = false
  ): Promise<T> {
    const owner = ++this.token;
    const control = <U>(step: 'commit' | 'rollback' | 'end' | 'plan') =>
      this.send<U>({ op: 'room', step, owner });
    let value: T | undefined;
    let rejection: Error | undefined;
    let failure: unknown,
      failed = false;
    try {
      const change = await this.send<RoomChange | 'busy'>({
        op: 'room',
        step: 'start',
        mode,
        owner,
        legacy,
      });
      if (change === 'busy') {
        if (mode === 'tick') return undefined as T;
        if (mode === 'action') {
          // The worker returns busy only after releasing the room lock.
          // Nothing was planned or staged, so no rollback is needed.
          const busy = Error('The colony is busy. Retry this action.');
          this.recovered.add(busy);
          return Promise.reject(busy);
        }
        throw Error('Colony unavailable during initialization.');
      }
      await this.publish(reloadView ? { ...change, reset: true } : change);
      if ((mode === 'action' || mode === 'tick') && work) {
        if ((await control('plan')) !== 'planning') throw Error('Lost room lease.');
        const effects: (() => void)[] = [];
        try {
          value = await this.callback(mode, work, effects);
        } catch (error) {
          failed = true;
          failure = error;
        }
        let update: RoomChange | undefined;
        if (!failed) {
          try {
            update = await control<RoomChange>('commit');
          } catch (error) {
            if (!(error instanceof Error)) throw error;
            if (error.name === 'RoomRejected') rejection = error;
            else if (error.name !== 'RoomCandidateError') throw error;
            failure = error;
            failed = true;
          }
        }
        if (failed) update = await control<RoomChange>('rollback');
        if (!update) throw Error('Missing room acknowledgement.');
        // A replay may contain later writes. Hydration follows publication
        // and replaces provisional records with that newer server snapshot.
        if (!failed) for (const publish of effects) publish();
        await this.publish(update);
      } else if (mode === 'read' && work) {
        try {
          value = await this.callback('read', work);
        } catch (error) {
          failure = error;
          failed = true;
        }
      }
      if ((await control('end')) !== 'ended') throw Error('Lost room lock.');
    } catch (error) {
      this.fatal();
      throw error;
    }
    // Only this path proves a first-attempt HTTP rejection followed by
    // complete restoration, view hydration and lock release.
    if (rejection) this.recovered.add(rejection);
    if (failed) throw failure;
    if (mode === 'action') this.successfulActions++;
    return value as T;
  }
  private queue<T>(
    mode: RoomMode,
    work?: (owner: RoomOwner) => Promise<T>,
    legacy?: RoomLegacy,
    reloadView = false
  ) {
    const result = this.serial.then(async () => {
      if (this.closed || !this.hydrate) throw Error('Room not available. Reload saved state.');
      const lost = new Promise<never>((_, reject) => {
        this.cancel = reject;
      });
      try {
        return await Promise.race([this.root(mode, work, legacy, reloadView), lost]);
      } finally {
        this.cancel = undefined;
      }
    });
    this.serial = result.then(() => undefined, this.recordFailure);
    return result;
  }
  initialize(legacy: RoomLegacy | undefined, hydrate: RoomHydrate) {
    if (!this.connected || this.hydrate)
      return Promise.reject(Error('Room not joined or already initialized.'));
    this.hydrate = hydrate;
    return this.queue<void>('initialize', undefined, legacy);
  }
  refresh(reloadView = false) {
    return this.queue<void>('refresh', undefined, undefined, reloadView);
  }
  run<T>(kind: RoomKind | 'read', work: (owner: RoomOwner) => Promise<T>) {
    return this.queue(kind, work);
  }
}
