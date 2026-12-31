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
  | ['object' | 'array', string]
  | ['end']
  | ['text', string]
  | ['binary', string, BinaryType, number]
  | ['bytes', Uint8Array];
export type SnapshotChunk = { tokens: Token[]; last: boolean };

export function* chunks(
  root: unknown,
  unwrap: (value: object) => object = (value) => value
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
        yield ['object', key];
        for (const name in raw) {
          if (Object.hasOwn(raw, name)) yield* visit(name, (raw as Record<string, unknown>)[name]);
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
        } else value = kind === 'array' ? [] : {};

        const parent = this.stack.at(-1);
        if (Array.isArray(parent)) parent.push(value);
        else if (parent) {
          if (key === '__proto__')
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
        if (kind === 'array' || kind === 'object')
          this.stack.push(value as Record<string, unknown>);
      }
    }
    if (last && (!this.started || this.stack.length || this.binary || this.text))
      throw Error('Incomplete save snapshot.');
    return this.root;
  }
}
