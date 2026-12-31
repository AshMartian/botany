import type { IDBPDatabase } from 'idb';
import { RoomHost } from './roomHost';
import { RoomNetwork } from './roomNetwork';
import { acquire } from './mutex';
import { openSchema, SaveSession } from './session';
import { chunks, SnapshotReader } from './snapshot';
import type { Command, ReplyFrame, RequestFrame, Validators } from './protocol';

// A dedicated worker serves one client with one database request in flight. Tests
// inject a port around this same host to exercise the actual storage protocol.
export class SaveHost {
  private reader = new SnapshotReader();
  private output?: ReturnType<typeof chunks>;
  private session?: SaveSession;
  private release?: () => Promise<void>;
  private db?: IDBPDatabase;
  private closed = false;
  private room?: RoomHost;
  private used = false;
  private logicalName = '';
  private readonly locks = new Map<string, () => Promise<void>>();

  constructor(
    private readonly post: (reply: ReplyFrame) => void,
    private readonly validators: Validators = {}
  ) {}

  private async end() {
    const release = this.release;
    this.session = this.release = undefined;
    this.db?.close();
    this.db = undefined;
    await release?.();
  }

  async close() {
    this.closed = true;
    const releases = [...this.locks.values()];
    this.locks.clear();
    await Promise.all([this.end(), this.room?.close(), ...releases.map((release) => release())]);
  }

  fail() {
    void this.close();
    this.post({
      id: 0,
      kind: 'fatal',
      name: 'SaveWorkerError',
      message: 'Lost save worker connection.',
    });
  }

  private async execute(command: Command) {
    if (command.op === 'room') {
      if (this.session) throw Error('Room control during database session.');
      if (command.step === 'join') {
        if (this.used) throw Error('Save scope already selected.');
        this.used = true;
        const network = await RoomNetwork.join(command.input);
        this.room = new RoomHost(network, this.validators, () => this.fail());
        return network.identity;
      }
      if (!this.room) throw Error('Missing room.');
      return this.room.execute(command);
    }
    this.used = true;
    if (command.op === 'begin') {
      if (this.session) throw Error('Save session already active.');
      this.logicalName = command.schema.name;
      if (!this.room && this.logicalName.startsWith('terraform-room-'))
        throw Error('Room credentials required.');
      const schema = this.room ? this.room.schema(command.schema, command.owner) : command.schema;
      this.release = await acquire(schema.name, () => this.fail());
      if (this.closed) throw Error('Save worker closed.');
      this.db = await openSchema(schema, () => this.fail());
      if (this.closed) throw Error('Save worker closed.');
      this.session = new SaveSession(this.db, schema, this.validators);
      return;
    }
    if (!this.session) throw Error('Missing save session.');
    if (command.op === 'commit') {
      await this.room?.capture(this.session, this.logicalName);
      await this.session.commit();
      return 'committed';
    }
    this.room?.authorize(command);
    return this.session.execute(command);
  }

  async receive(frame: RequestFrame) {
    const { id } = frame;
    if (this.closed) return;
    // These frames can arrive during a session. Never touch its reader,
    // output or staged writes when acquiring or releasing a command lock.
    if (frame.kind === 'acquire') {
      const { name } = frame;
      let release;
      try {
        if (!name || name.length > 128 || this.locks.has(name))
          throw Error('Invalid command lock.');
        this.used = true;
        release = await acquire('command:' + (this.room?.lockName(name) ?? name), () =>
          this.fail()
        );
      } catch (error) {
        this.post({ id, kind: 'error', name: 'LockError', message: String(error).slice(0, 2048) });
        return;
      }
      if (this.closed) return release();
      this.locks.set(name, release);
      this.post({ id, kind: 'acquired' });
      return;
    }
    if (frame.kind === 'release') {
      const release = this.locks.get(frame.name);
      if (!release) throw Error('Missing command lock.');
      this.locks.delete(frame.name);
      await release();
      this.post({ id, kind: 'released' });
      return;
    }
    let committed = false;
    try {
      if (frame.kind === 'abort') {
        this.reader = new SnapshotReader();
        this.output = undefined;
        await this.end();
        this.post({ id, kind: 'ack' });
        return;
      }
      if (frame.kind === 'input') {
        const command = this.reader.append(frame.chunk) as Command;
        if (!frame.chunk.last) {
          this.post({ id, kind: 'ack' });
          return;
        }
        this.reader = new SnapshotReader();
        const result = await this.execute(command);
        if (command.op === 'commit') {
          committed = true;
          await this.end();
        }
        this.output = chunks(result, undefined, true);
      }
      const result = this.output?.next();
      if (!result || result.done) throw Error('Missing save response.');
      if (result.value.last) this.output = undefined;
      this.post({ id, kind: 'output', chunk: result.value });
    } catch (error) {
      // Cleanup and reply delivery happen after native completion. Treat
      // failures there as lost acknowledgments and fence queued drafts.
      if (committed) {
        this.fail();
        return;
      }
      this.reader = new SnapshotReader();
      this.output = undefined;
      await this.end();
      const cause = error as Error;
      this.post({
        id,
        kind: 'error',
        name: String(cause?.name ?? 'Error').slice(0, 128),
        message: String(cause?.message ?? 'Save failed.').slice(0, 2048),
      });
    }
  }
}
