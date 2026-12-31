import { withSharedMutation } from '@/services/shared/SharedClient';
import { gameSaves } from '@/services/GameSaves';

// All players edit the same world. Hold this outer lock through the durable
// debit, separate structure write, and receipt closure or compensation.
export function withConstructionMutex<T>(_playerId: string, operation: () => Promise<T>) {
  const client = gameSaves();
  return withSharedMutation(() => client.withCommand('construction', operation));
}
