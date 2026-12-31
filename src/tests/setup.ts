import 'fake-indexeddb/auto';
import { afterEach, beforeEach } from 'vitest';
import { cleanup } from '@testing-library/vue';
import { gameSaves, setGameSaveClient } from '@/services/GameSaves';
import { createTestGameClient } from './persistence/testTransport';

beforeEach(() => setGameSaveClient(createTestGameClient()));

afterEach(async () => {
  cleanup();
  // Mounted components can still have initialization in flight. Drain
  // through the real commit/abort path before replacing the test client.
  await gameSaves().flush().catch(() => undefined);
});
