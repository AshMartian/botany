// One bounded packet per message. The next packet is produced only after the peer
// responds, so neither endpoint can fill the event queue with a whole snapshot.
const BLOCK = 8192;
const MAX_TOKENS = 1024;
const MAX_BYTES = 32768;
const arrays = {
  ArrayBuffer,
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
};
type BinaryType = keyof typeof arrays;
type Scalar = string | number | boolean | null | undefined;
type Token =
  | ['value', string, Scalar]
  | ['object' | 'array' | 'table', string]
  | ['end']
  | ['text', string]
  | ['binary', string, BinaryType, number]
  | ['bytes', Uint8Array];
export type SnapshotChunk = { tokens: Token[]; last: boolean };

// Rebuilding a single very wide object or Set can stall a browser task at a
// hash-table resize, even with small message packets. Only the client uses
// these bounded pages. Rows and all worker/IndexedDB values stay plain.
const TABLE_THRESHOLD = 4096;
const PAGE_SIZE = 1024;
type Page = Record<string, unknown>;

const tables = new WeakMap<object, OwnedTable>();

class OwnedTable {
  readonly pages: Page[] = [];
  revision = 0;
  private length = 0;
  private recent?: Page;

  private tail() {
    if (this.length++ % PAGE_SIZE === 0) this.pages.push(Object.create(null));
    return this.pages[this.pages.length - 1];
  }

  // The worker emits each own enumerable key exactly once. Append while
  // decoding, before exposing the table to any code that can edit it.
  append(key: string, value: unknown) {
    this.tail()[key] = value;
  }

  private find(key: PropertyKey) {
    if (this.recent && Object.hasOwn(this.recent, key)) return this.recent;
    // Individual planner edits check at most one lookup per page. Keep
    // sequential inspection cheap and stream pages directly when saving.
    return (this.recent = this.pages.find((page) => Object.hasOwn(page, key)));
  }

  record() {
    const table = new Proxy<Page>(
      {},
      {
        get: (target, key, receiver) => {
          const page = this.find(key);
          return page ? Reflect.get(page, key) : Reflect.get(target, key, receiver);
        },
        has: (target, key) => !!this.find(key) || Reflect.has(target, key),
        ownKeys: () => this.pages.flatMap((page) => Reflect.ownKeys(page)),
        getOwnPropertyDescriptor: (_, key) => {
          const page = this.find(key);
          return page && Reflect.getOwnPropertyDescriptor(page, key);
        },
        // Ordinary assignment also calls defineProperty with the proxy receiver.
        defineProperty: (target, key, descriptor) => {
          if (typeof key !== 'string' || 'get' in descriptor || 'set' in descriptor)
            throw Error('Unsupported save table property.');
          const page = this.find(key) ?? this.tail();
          if (!Reflect.defineProperty(page, key, descriptor)) return false;
          // A nonconfigurable property must also exist on the proxy target.
          // Only explicit planner edits can create these, never decoded rows.
          const actual = Reflect.getOwnPropertyDescriptor(page, key);
          if (actual && !actual.configurable) Object.defineProperty(target, key, actual);
          this.revision++;
          return true;
        },
        deleteProperty: (_, key) => {
          const page = this.find(key);
          if (!page) return true;
          if (!Reflect.deleteProperty(page, key)) return false;
          this.revision++;
          return true;
        },
        // Virtual keys cannot legally coexist with a sealed proxy target.
        preventExtensions: () => false,
        setPrototypeOf: () => false,
      }
    );
    tables.set(table, this);
    return table;
  }
}

export function* chunks(
  root: unknown,
  unwrap: (value: object) => object = (value) => value,
  workerOutput = false
): Generator<SnapshotChunk> {
  const parents = new Set<object>();
  function* visit(key: string, value: unknown): Generator<Token> {
    if (key.length > BLOCK / 2) throw Error('Save property name too long.');
    if (typeof value === 'string') {
      let offset = 0;
      while (value.length - offset > BLOCK) {
        yield ['text', value.slice(offset, offset + BLOCK)];
        offset += BLOCK;
      }
      yield ['value', key, value.slice(offset)];
    } else if (value == null || typeof value === 'boolean' || typeof value === 'number') {
      yield ['value', key, value];
    } else if (typeof value === 'object') {
      const raw = unwrap(value);
      if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
        const type = raw.constructor.name as BinaryType;
        if (!Object.hasOwn(arrays, type)) throw Error('Unsupported binary save value.');
        const bytes =
          raw instanceof ArrayBuffer
            ? new Uint8Array(raw)
            : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
        yield ['binary', key, type, bytes.length];
        for (let i = 0; i < bytes.length; i += BLOCK) {
          // A subarray alone would clone the *whole* underlying live buffer.
          yield ['bytes', bytes.slice(i, i + BLOCK)];
        }
        return;
      }
      if (parents.has(raw)) throw Error('Circular save value.');
      parents.add(raw);
      if (Array.isArray(raw)) {
        yield ['array', key];
        const size = raw.length;
        for (let i = 0; i < size; i++) yield* visit('', raw[i]);
      } else {
        const proto = Object.getPrototypeOf(raw);
        if (proto !== null && proto.constructor?.name !== 'Object')
          throw Error('Unsupported save object.');
        // Object.keys and even the first step of for-in can synchronously
        // enumerate the entire object. Detect width while already off-thread.
        const table = tables.get(raw);
        const revision = table?.revision;
        if (table) {
          yield ['object', key];
          for (const page of table.pages) {
            for (const name of Object.keys(page)) yield* visit(name, page[name]);
            if (table.revision !== revision) throw Error('Save table changed during upload.');
          }
        } else {
          const names = Object.keys(raw);
          yield [workerOutput && names.length > TABLE_THRESHOLD ? 'table' : 'object', key];
          for (const name of names) yield* visit(name, (raw as Page)[name]);
        }
      }
      parents.delete(raw);
      yield ['end'];
    } else throw Error('Unsupported save value.');
  }

  let tokens: Token[] = [],
    bytes = 0,
    start = performance.now();
  for (const token of visit('', root)) {
    bytes += 16 + (token[0] === 'bytes' ? token[1].byteLength : 2 * (token[1]?.length ?? 0));
    if (token[0] === 'value' && typeof token[2] === 'string') bytes += token[2].length * 2;
    tokens.push(token);
    if (
      tokens.length >= MAX_TOKENS ||
      bytes >= MAX_BYTES ||
      (tokens.length % 32 === 0 && performance.now() - start >= 3)
    ) {
      yield { tokens, last: false };
      tokens = [];
      bytes = 0;
      start = performance.now();
    }
  }
  yield { tokens, last: true };
}

export class SnapshotReader {
  constructor(private readonly client = false) {}
  private stack: (Record<string, unknown> | unknown[])[] = [];
  private text = '';
  private binary?: Uint8Array;
  private offset = 0;
  private root: unknown;
  private started = false;

  append({ tokens, last }: SnapshotChunk): unknown {
    for (const token of tokens) {
      const [kind, key] = token;
      if (kind === 'end') {
        if (!this.stack.pop()) throw Error('Unexpected save object end.');
      } else if (kind === 'text') {
        this.text += key;
      } else if (kind === 'bytes') {
        if (!this.binary) throw Error('Unexpected save bytes.');
        this.binary.set(key, this.offset);
        this.offset += key.length;
        if (this.offset === this.binary.length) this.binary = undefined;
      } else {
        let value: unknown;
        if (kind === 'binary') {
          const buffer = new ArrayBuffer(token[3]);
          this.binary = buffer.byteLength ? new Uint8Array(buffer) : undefined;
          this.offset = 0;
          value = token[2] === 'ArrayBuffer' ? buffer : new arrays[token[2]](buffer);
        } else if (kind === 'value') {
          value = this.text ? this.text + token[2] : token[2];
          this.text = '';
        } else if (kind === 'table') {
          if (!this.client) throw Error('Unexpected save table.');
          value = new OwnedTable().record();
        } else value = kind === 'array' ? [] : {};

        const parent = this.stack.at(-1);
        if (Array.isArray(parent)) parent.push(value);
        else if (parent) {
          const table = tables.get(parent);
          if (table) table.append(key, value);
          else if (key === '__proto__')
            Object.defineProperty(parent, key, {
              value,
              enumerable: true,
              writable: true,
              configurable: true,
            });
          else parent[key] = value;
        } else {
          if (this.started) throw Error('Extra save root.');
          this.root = value;
          this.started = true;
        }
        if (kind === 'array' || kind === 'object' || kind === 'table')
          this.stack.push(value as Record<string, unknown>);
      }
    }
    if (last && (!this.started || this.stack.length || this.binary || this.text))
      throw Error('Incomplete save snapshot.');
    return this.root;
  }
}
