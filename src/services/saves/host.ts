import type { IDBPDatabase } from 'idb';
import { acquire } from './mutex';
import { openSchema, SaveSession } from './session';
import { chunks, SnapshotReader } from './snapshot';
import type { Command, ReplyFrame, RequestFrame, Validators } from './protocol';

// A dedicated worker serves one client with one request in flight. Tests
// inject a port around this same host to exercise the actual storage protocol.
export class SaveHost {
  private reader = new SnapshotReader();
  private output?: ReturnType<typeof chunks>;
  private session?: SaveSession;
  private release?: () => Promise<void>;
  private db?: IDBPDatabase;
  private closed = false;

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
    await this.end();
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
    if (command.op === 'begin') {
      if (this.session) throw Error('Save session already active.');
      this.release = await acquire(command.schema.name, () => this.fail());
      if (this.closed) throw Error('Save worker closed.');
      this.db = await openSchema(command.schema, () => this.fail());
      if (this.closed) throw Error('Save worker closed.');
      this.session = new SaveSession(this.db, command.schema, this.validators);
      return;
    }
    if (!this.session) throw Error('Missing save session.');
    if (command.op === 'commit') {
      await this.session.commit();
      return 'committed';
    }
    return this.session.execute(command);
  }

  async receive(frame: RequestFrame) {
    const { id } = frame;
    if (this.closed) return;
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
        this.output = chunks(result);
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
