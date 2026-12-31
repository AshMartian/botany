import { buildingSchema, inventorySchema, terrainSchema } from './gameSchemas';
import { STARSHIP_STORAGE_KEY } from '@/models/starship/ShipState';
import { COLONY_KEY } from './gameKeys';
import { acquire } from './mutex';
import type { Operation, SaveSchema, Validators } from './protocol';
import { Rejected, RoomNetwork } from './roomNetwork';
import type { RoomRequest, RoomLegacy } from './roomProtocol';
import {
  fromPatch,
  identity,
  migration,
  notification,
  toPatch,
  type Row,
  type Update,
} from './roomRecords';
import { openSchema, SaveSession } from './session';

const schemas = [inventorySchema, buildingSchema, terrainSchema];
const generation = 'replica-connection-v2';

// No shared replica is readable outside the room lifetime lock. A second
// connection for this player displaces the first. The original connection
// can never resume reads of the new connection's partially applied reset.
export class RoomHost {
  private revision = 0;
  private fence?: number;
  private release?: () => Promise<void>;
  private owner?: number;
  private writable = false;
  private readonly dirty = new Map<string, Row>();
  private readonly prefix: string;
  private readonly player: string;
  private readonly connection: string;
  private closed = false;
  constructor(
    private network: RoomNetwork,
    private validators: Validators,
    private lost: () => void
  ) {
    this.prefix = 'terraform-room-' + network.identity.code + '-';
    this.player = network.identity.playerId;
    this.connection = network.identity.connection;
  }
  private check() {
    if (this.closed) throw Error('Closed room.');
  }
  async close() {
    this.closed = true;
    this.network.close();
    await this.end();
  }
  private async end() {
    this.owner = undefined;
    this.writable = false;
    this.dirty.clear();
    const release = this.release;
    this.release = undefined;
    await release?.();
  }
  lockName(name: string) {
    return this.prefix + name;
  }
  private physical(schema: SaveSchema) {
    return { ...schema, name: this.prefix + this.player + '-' + schema.name };
  }
  schema(input: SaveSchema, owner?: number) {
    if (!owner || owner !== this.owner) throw Error('Missing room owner.');
    const schema = schemas.find((s) => s.name === input.name);
    if (!schema || JSON.stringify(input) !== JSON.stringify(schema))
      throw Error('Invalid room schema.');
    return this.physical(schema);
  }
  authorize(command: Operation) {
    if (
      !this.writable &&
      !['get', 'getAll', 'getAllKeys', 'polarLedger', 'readJSON'].includes(command.op)
    )
      throw Error('Room session is read-only.');
  }
  async capture(session: SaveSession, db: string) {
    for (const row of await session.changes()) {
      if (row.store === 'game-json' && [identity, migration, generation].includes(String(row.key)))
        throw Error('Reserved room key.');
      this.stage({ db, ...row });
    }
  }
  private stage(row: Row) {
    this.dirty.set(JSON.stringify([row.db, row.store, row.key]), row);
  }
  // Called only under the lifetime lock and outside gameplay DB sessions.
  private async native<T>(schema: SaveSchema, work: (tx: SaveSession) => Promise<T>) {
    this.check();
    const db = await openSchema(this.physical(schema), this.lost);
    try {
      const session = new SaveSession(db, schema, this.validators);
      const value = await work(session);
      this.check();
      await session.commit();
      return value;
    } finally {
      db.close();
    }
  }
  private async apply(update: Update, force = false) {
    if (
      !Number.isSafeInteger(update?.revision) ||
      update.revision < this.revision ||
      typeof update.reset !== 'boolean' ||
      (force && !update.reset) ||
      !Array.isArray(update.patches)
    )
      throw Error('Invalid colony update.');
    const rows: Row[] = [];
    for (const patch of update.patches) {
      const row = fromPatch(patch, this.player, this.validators);
      if (row) rows.push(row);
    }
    if (update.reset) {
      if (
        !rows.some(
          (row) => row.store === 'game-json' && row.key === COLONY_KEY && row.value !== undefined
        ) ||
        (this.revision > 0 &&
          !rows.some(
            (row) => row.store === 'game-json' && row.key === migration && row.value === 'true'
          ))
      )
        throw Error('Incomplete colony reset.');
    }
    // Validate everything before the first native commit. Any failure in
    // this multi-DB apply is terminal; a fresh client starts from after=0.
    for (const schema of schemas) {
      const batch = rows.filter((row) => row.db === schema.name);
      if (!update.reset && !batch.length) continue;
      await this.native(schema, async (session) => {
        if (update.reset) {
          for (const store of Object.keys(schema.stores))
            await session.execute({ op: 'clear', store });
          if (schema === inventorySchema) {
            await session.execute({ op: 'saveJSON', key: generation, value: this.connection });
            await session.execute({
              op: 'saveJSON',
              key: identity,
              value: this.player,
              validator: 'identity',
            });
          }
        }
        for (const { store, key, value } of batch) {
          await session.execute(
            value === undefined
              ? { op: 'delete', store, key }
              : { op: 'put', store, key: schema.stores[store].keyPath ? undefined : key, value }
          );
        }
      });
    }
    this.revision = update.revision;
    return notification(rows, this.revision, update.reset);
  }
  private async migrate(legacy?: RoomLegacy) {
    const current = this.network.identity;
    await this.native(inventorySchema, async (session) => {
      const read = (key: string) => session.execute({ op: 'readJSON', key });
      if ((await read(migration)) === true) return;
      const old =
        this.network.resumed && legacy?.playerId === this.player && legacy.token === current.token
          ? legacy
          : undefined;
      for (const [key, raw, validator] of [
        [STARSHIP_STORAGE_KEY, old?.ship, 'legacyShip'],
        ['terraform-navigation-v1', old?.navigation, 'navigation'],
        ['playerGlobalPosition', old?.position, 'position'],
      ] as const) {
        if ((await read(key)) !== undefined) continue;
        if (raw != null) await session.execute({ op: 'importJSON', key, validator, value: raw });
        else if (key === 'playerGlobalPosition') {
          const { x, z } = current.spawn;
          await session.execute({
            op: 'saveJSON',
            key,
            validator,
            value: { position: { x: x / 18432, z: z / 9216 } },
          });
        }
      }
      await session.execute({ op: 'saveJSON', key: migration, value: true });
      for (const row of await session.changes()) this.stage({ db: inventorySchema.name, ...row });
    });
  }
  private async commit() {
    let patches;
    try {
      patches = [...this.dirty.values()].map((row) => toPatch(row, this.player, this.validators));
    } catch (error) {
      // Serialization failed before any submission. Restore the old view.
      throw Object.assign(Error(error instanceof Error ? error.message : 'Invalid colony data.'), {
        name: 'RoomCandidateError',
      });
    }
    this.check();
    if (!this.fence) throw Error('Missing colony fence.');
    const result = await this.network.commit(this.fence, this.revision, patches);
    this.fence = undefined;
    const change = notification(this.dirty.values(), result.revision, false);
    this.dirty.clear();
    this.revision = result.revision;
    // The replayed receipt may be behind the current room revision.
    if (result.replay) return this.apply(await this.network.state(0), true);
    return change;
  }
  private async start({ mode, owner, legacy }: Extract<RoomRequest, { step: 'start' }>) {
    if (this.release || !owner) throw Error('Room already active.');
    const release = await acquire('room:' + this.prefix, this.lost);
    if (this.closed) {
      await release();
      this.check();
    }
    this.release = release;
    this.owner = owner;
    if (mode === 'initialize') {
      // Upgrade original fixed-version room DBs without erasing any data.
      for (const schema of schemas)
        (await openSchema({ ...schema, name: this.prefix + schema.name }, this.lost)).close();
    } else {
      const stored = await this.native(inventorySchema, (tx) =>
        tx.execute({ op: 'readJSON', key: generation })
      );
      if (stored !== this.connection) throw Error('Room connection changed.');
    }
    if (mode === 'read') return notification([], this.revision, false);
    if (mode === 'refresh') return this.apply(await this.network.state(this.revision));
    const lease = await this.network
      .begin(this.revision, mode === 'tick' ? 'tick' : 'action')
      .catch(async (error) => {
        if (error instanceof Rejected && error.status === 423) {
          await this.end();
          return error;
        }
        throw error;
      });
    if (lease instanceof Rejected) return 'busy';
    if (!Number.isSafeInteger(lease?.fence) || lease.fence <= 0)
      throw Error('Invalid colony fence.');
    this.fence = lease.fence;
    const update = await this.apply(lease, mode === 'initialize');
    if (mode !== 'initialize') return update;
    await this.migrate(legacy);
    if (this.dirty.size) await this.commit();
    else {
      await this.network.release(this.fence);
      this.fence = undefined;
    }
    return { ...update, revision: this.revision };
  }
  async execute(request: Exclude<RoomRequest, { step: 'join' }>) {
    this.check();
    if (request.step === 'start') return this.start(request);
    if (!this.release || this.owner !== request.owner) throw Error('Missing room ownership.');
    if (request.step === 'end') {
      if (this.fence) throw Error('Unresolved room command.');
      await this.end();
      return 'ended';
    }
    if (!this.fence) throw Error('Missing room lease.');
    if (request.step === 'plan') {
      this.writable = true;
      return 'planning';
    }
    this.writable = false;
    if (request.step === 'commit') return this.commit();
    this.dirty.clear();
    await this.network.release(this.fence);
    this.fence = undefined;
    return this.apply(await this.network.state(0), true);
  }
}
