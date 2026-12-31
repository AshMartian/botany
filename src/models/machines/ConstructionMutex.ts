import { withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import { gameSaves } from '@/services/GameSaves';

// All players edit the same world. Hold this outer lock through the durable
// debit, separate structure write, and receipt closure or compensation.
export function withConstructionMutex<T>(
  _playerId: string,
  operation: () => Promise<T>,
  room?: RoomOwner
) {
  const client = gameSaves();
  return withSharedMutation((owner) => client.withCommand('construction', operation, owner), room);
}
