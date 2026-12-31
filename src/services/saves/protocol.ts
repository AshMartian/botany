import type { RoomRequest } from './roomProtocol';
import type { SnapshotChunk } from './snapshot';

export interface SaveSchema {
  name: string;
  version: number;
  stores: Record<
    string,
    {
      keyPath?: string;
      indexes?: Record<string, { keyPath: string; unique?: boolean }>;
    }
  >;
  jsonStore?: string;
}

export type SaveKey = string | number;
export type Validators = Record<string, (value: unknown) => unknown>;
export type Operation =
  | { op: 'get'; store: string; key: SaveKey; validator?: string }
  | { op: 'polarLedger'; store: string }
  | { op: 'getAll'; store: string; validator?: string }
  | { op: 'getAllKeys' | 'clear'; store: string }
  | { op: 'put' | 'add'; store: string; key?: SaveKey; value: unknown; validator?: string }
  | { op: 'delete'; store: string; key: SaveKey }
  | { op: 'saveJSON' | 'importJSON'; key: string; value: unknown; validator?: string }
  | { op: 'readJSON'; key: string; validator?: string }
  | { op: 'deleteJSON'; key: string };

export type Command =
  | RoomRequest
  | Operation
  | { op: 'begin'; schema: SaveSchema; owner?: number }
  | { op: 'commit' };
export type RequestFrame = { id: number } & (
  | { kind: 'input'; chunk: SnapshotChunk }
  | { kind: 'pull' | 'abort' }
  | { kind: 'acquire' | 'release'; name: string }
);
export type ReplyFrame = { id: number } & (
  | { kind: 'ack' }
  | { kind: 'acquired' | 'released' }
  | { kind: 'output'; chunk: SnapshotChunk }
  | { kind: 'error' | 'fatal'; name: string; message: string }
);
