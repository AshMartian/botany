export type RoomKind = 'action' | 'tick';
export interface JoinRoom {
  code?: string;
  name?: string;
  token?: string;
}
export interface RoomIdentity {
  readonly code: string;
  readonly playerId: string;
  readonly name: string;
  readonly playerName?: string;
  readonly token: string;
  readonly connection: string;
  readonly spawn: Readonly<{ x: number; z: number }>;
}
export interface RoomLegacy {
  playerId: string;
  token: string;
  position: string | null;
  ship: string | null;
  navigation: string | null;
}
export interface RoomChange {
  revision: number;
  reset: boolean;
  stores: string[];
  terrainKeys: string[];
}
export type RoomMode = RoomKind | 'initialize' | 'refresh' | 'read';
export type RoomRequest =
  | { op: 'room'; step: 'join'; input: JoinRoom }
  | { op: 'room'; step: 'start'; mode: RoomMode; owner: number; legacy?: RoomLegacy }
  | { op: 'room'; step: 'plan' | 'commit' | 'rollback' | 'end'; owner: number };
