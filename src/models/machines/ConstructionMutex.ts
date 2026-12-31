import { gameSaves } from '@/services/GameSaves';

// All players edit the same world. Hold this outer lock through the durable
// debit, separate structure write, and receipt closure or compensation.
export function withConstructionMutex<T>(_playerId: string, operation: () => Promise<T>) {
  return gameSaves().withCommand('construction', operation);
}
