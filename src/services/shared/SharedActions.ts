import { checkpointActive, gameSaves } from '@/services/GameSaves';
import type { RoomOwner } from '../saves';
import { sharedActive, worldScope } from './WorldScope';
import { reactive } from 'vue';

import type { Appearance, Emote, ActivityPose } from './SocialTypes';
export interface PeerPose {
  appearance?: Appearance;
  emote?: Emote | null;
  id: string;
  name: string;
  pose: { x: number; y: number; z: number; yaw: number; chart?: 'raster' | 'north' | 'south' };
}
export const sharedStatus = reactive({
  code: worldScope.code,
  name: '',
  connection: 'connecting',
  error: '',
  peers: [] as PeerPose[],
  savedRevision: 0,
  activity: [] as ActivityPose[],
});
export function offline() {
  sharedStatus.connection = 'offline';
  sharedStatus.error = 'Save unconfirmed. Reconnect to load the latest colony.';
}

// Authority must be supplied by the original caller. No store, queue phase
// or boolean can cause an independent call to inherit another action's lease.
export type { RoomOwner };
export function afterCommit(room: RoomOwner | undefined, publish: () => void) {
  if (!room) return publish();
  const client = gameSaves(),
    scene = globalThis.scene;
  room.afterCommit(() => {
    if (client === gameSaves() && (!scene || (scene === globalThis.scene && !scene.isDisposed)))
      publish();
  });
}
export function withSharedMutation<T>(
  work: (room?: RoomOwner) => Promise<T>,
  room?: RoomOwner,
  kind: 'action' | 'tick' = 'action'
): Promise<T> {
  const client = gameSaves();
  if (!sharedActive() && !room && client.roomRevision === undefined) return work();
  if (room) return client.withRoomOwner(room, () => work(room));
  if (kind === 'tick' && checkpointActive()) return Promise.resolve(undefined as T);
  if (client.unavailable || sharedStatus.connection === 'offline') {
    offline();
    return Promise.reject(Error('Reconnect before saving.'));
  }
  return client
    .withRoomCommand(async (owner) => {
      if (client !== gameSaves() || !owner) throw Error('Save connection changed.');
      if (sharedStatus.connection !== 'reconnecting') sharedStatus.connection = 'saving';
      return work(owner);
    }, kind)
    .finally(() => {
      if (client !== gameSaves()) return;
      if (client.unavailable) offline();
      else if (sharedStatus.connection === 'saving') sharedStatus.connection = 'connected';
    }) as Promise<T>;
}
