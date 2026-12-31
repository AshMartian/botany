// Shared module instance so timing probes see the same private key indexes as the client.
export { SaveClient, createSaveClient } from '@/services/saves';
export { chunks, SnapshotReader } from '@/services/saves/snapshot';
export { newProduction, unitFor } from '@/models/machines/Production';
export { registerPoint } from '@/models/terrain/GeologyRegistration';
