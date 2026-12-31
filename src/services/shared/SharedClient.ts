import { reactive } from 'vue';
import { decodeRecord, encodeRecord, replicaDatabase, schemas } from './WorldDatabase';
import { sharedActive, sharedStorageKey, trackSharedTask, worldScope } from './WorldScope';

export interface SharedPatch {
  db: string;
  store: string;
  key: string | number;
  value?: unknown;
  delete?: boolean;
}
interface Update {
  revision: number;
  reset: boolean;
  patches: SharedPatch[];
}
interface Credential {
  code: string;
  token: string;
  connection: string;
  playerId: string;
  name: string;
}
export interface PeerPose {
  id: string;
  name: string;
  pose: { x: number; y: number; z: number; yaw: number };
}
export const sharedStatus = reactive({
  code: worldScope.code,
  name: '',
  connection: 'connecting',
  error: '',
  peers: [] as PeerPose[],
  savedRevision: 0,
});
let credential: Credential | null = null,
  revision = 0,
  simulator = '',
  ready = false;
let queue = Promise.resolve(),
  phase: 'open' | 'closing' | '' = '';
let hydrate: (patches: SharedPatch[], reset: boolean) => Promise<void> = async () => undefined;
let flush: () => Promise<void> = async () => undefined;
let pose: () => PeerPose['pose'] | null = () => null;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sessionKey = (code: string) => 'terraform-shared-session-' + code;
export function bindSharedView(callbacks: {
  hydrate: typeof hydrate;
  flush: typeof flush;
  pose: typeof pose;
}) {
  hydrate = callbacks.hydrate;
  flush = callbacks.flush;
  pose = callbacks.pose;
  ready = true;
  worldScope.booting = false;
}
export function sharedSimulationOwner() {
  return (
    !sharedActive() ||
    (ready &&
      !document.hidden &&
      simulator === credential?.playerId &&
      !worldScope.writing &&
      sharedStatus.connection === 'connected')
  );
}
async function request(action: string, input?: unknown) {
  if (!credential) throw Error('Join a colony before playing.');
  const response = await fetch(`/api/colonies/${credential.code}/${action}`, {
    method: input === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + credential.token,
      'X-Colony-Connection': credential.connection,
    },
    body: input === undefined ? undefined : JSON.stringify(input),
    signal: AbortSignal.timeout(12_000),
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(Error(data.error || 'The colony could not be reached.'), {
      status: response.status,
    });
  return data;
}
async function apply(update: Update) {
  worldScope.receiving = true;
  try {
    if (update.reset) {
      for (const name of Object.keys(schemas)) {
        const db = await replicaDatabase(name);
        const stores = [...db.objectStoreNames];
        const tx = db.transaction(stores, 'readwrite');
        for (const store of stores) void tx.objectStore(store).clear();
        await tx.done;
      }
      const keys = Object.keys(localStorage).filter((key) =>
        key.startsWith(`terraform-room-${worldScope.code}:terraform-`)
      );
      for (const key of keys) localStorage.removeItem(key);
    }
    const grouped = new Map<string, SharedPatch[]>();
    for (const patch of update.patches) {
      if (patch.db === 'local') {
        if (!sharedStorageKey(String(patch.key))) continue;
        if (patch.delete) localStorage.removeItem(String(patch.key));
        else
          localStorage.setItem(
            String(patch.key),
            typeof patch.value === 'string' ? patch.value : JSON.stringify(patch.value)
          );
      } else {
        if (!grouped.has(patch.db)) grouped.set(patch.db, []);
        grouped.get(patch.db)!.push(patch);
      }
    }
    for (const [name, patches] of grouped) {
      const db = await replicaDatabase(name);
      const tx = db.transaction([...new Set(patches.map((p) => p.store))], 'readwrite');
      void tx.done.catch(() => undefined);
      for (const patch of patches) {
        const store = tx.objectStore(patch.store);
        if (patch.delete) void store.delete(patch.key);
        else if (store.keyPath) void store.put(decodeRecord(patch.value));
        else void store.put(decodeRecord(patch.value), patch.key);
      }
      await tx.done;
    }
    revision = update.revision;
    sharedStatus.savedRevision = revision;
    if (ready) await hydrate(update.patches, update.reset);
  } finally {
    worldScope.receiving = false;
  }
}
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation);
  queue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}
async function settle() {
  for (let i = 0; i < 30; i++) {
    await Promise.resolve();
    if (worldScope.failures.length) throw worldScope.failures[0];
    if (!worldScope.pending.size) return;
    await Promise.allSettled([...worldScope.pending]);
  }
  throw Error('The colony is still saving. Retry this action.');
}
async function capture(): Promise<SharedPatch[]> {
  const patches: SharedPatch[] = [];
  for (const record of worldScope.dirty.values()) {
    const value =
      record.db === 'local'
        ? localStorage.getItem(String(record.key))
        : await (await replicaDatabase(record.db)).get(record.store, record.key);
    patches.push(
      value === undefined || value === null
        ? { ...record, delete: true }
        : { ...record, value: encodeRecord(value) }
    );
  }
  return patches;
}
/** A local action runs only after acquiring and refreshing a fenced durable region transaction. */
export function withSharedMutation<T>(
  operation: () => Promise<T>,
  kind: 'action' | 'tick' = 'action'
): Promise<T> {
  if (!sharedActive()) return operation();
  requireRoomWorker();
  if (worldScope.writing && phase === 'open')
    return trackSharedTask(Promise.resolve().then(operation));
  return enqueue(async () => {
    if (!credential || sharedStatus.connection === 'offline')
      throw Error('Reconnect to save colony changes.');
    let lease: (Update & { fence: number }) | undefined;
    try {
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          lease = await request('begin', { region: 'home', kind, wait: true, after: revision });
          break;
        } catch (error) {
          if ((error as { status?: number }).status !== 423 || kind === 'tick') throw error;
          await wait(40 + Math.random() * 70);
        }
      }
      if (!lease) throw Error('The colony is busy. Retry your action.');
      await apply(lease);
      worldScope.dirty.clear();
      worldScope.failures = [];
      worldScope.writing = true;
      phase = 'open';
      sharedStatus.connection = 'saving';
      const value = await operation();
      await settle();
      await flush();
      await settle();
      phase = 'closing';
      const patches = await capture();
      const payload = {
        region: 'home',
        fence: lease.fence,
        base: lease.revision,
        requestId: crypto.randomUUID(),
        patches,
      };
      let committed;
      try {
        committed = await request('commit', payload);
      } catch (error) {
        // The acknowledgement may have been lost after a durable SQLite commit.
        if ((error as { status?: number }).status) throw error;
        committed = await request('commit', payload);
      }
      revision = committed.revision;
      sharedStatus.savedRevision = revision;
      worldScope.dirty.clear();
      sharedStatus.connection = 'connected';
      sharedStatus.error = '';
      return value;
    } catch (error) {
      if (kind === 'tick' && (error as { status?: number }).status === 423) return undefined as T;
      if (lease) await request('release', { fence: lease.fence }).catch(() => undefined);
      worldScope.writing = false;
      await request('state?after=0')
        .then(apply)
        .catch(() => undefined);
      sharedStatus.error = (error as Error).message;
      sharedStatus.connection = 'reconnecting';
      throw error;
    } finally {
      worldScope.writing = false;
      phase = '';
    }
  });
}
// Temporary integration fence. Remove only with worker-scoped replica support.
function requireRoomWorker() {
  throw Error('Shared saves require a room-scoped worker.');
}
export async function connectColony(code?: string, name = 'Explorer') {
  requireRoomWorker();
  const connection = crypto.randomUUID();
  const saved = code && localStorage.getItem(sessionKey(code));
  const response = await fetch(code ? `/api/colonies/${code}/join` : '/api/colonies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connection, name, ...(saved ? { token: saved } : {}) }),
    signal: AbortSignal.timeout(12_000),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'The colony could not be reached.');
  localStorage.setItem(sessionKey(result.code), result.token);
  return result as Credential &
    Update & { home: { x: number; z: number }; spawn: { x: number; z: number } };
}
export async function prepareSharedColony() {
  if (!sharedActive()) return;
  try {
    const joined = await connectColony(
      worldScope.code,
      new URL(location.href).searchParams.get('crew') || 'Explorer'
    );
    credential = joined;
    sharedStatus.name = joined.name;
    await apply(joined);
    localStorage.setItem('terraform_together_player_id', joined.playerId);
    if (!localStorage.getItem('playerGlobalPosition'))
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({ position: { x: joined.spawn.x / 18432, z: joined.spawn.z / 9216 } })
      );
    sharedStatus.connection = 'connected';
    void stream();
    let pulsing = false,
      lastPulse = 0,
      lastPose = '';
    const pulseDue = () => {
      const current = ready ? pose() : null;
      const packed = current
        ? JSON.stringify(Object.values(current).map((n) => Math.round(n * 50)))
        : '';
      if (packed === lastPose && performance.now() - lastPulse < 1000) return false;
      lastPose = packed;
      lastPulse = performance.now();
      return true;
    };
    const pulse = async () => {
      if (pulsing) return;
      pulsing = true;
      try {
        const result = await request('pulse', {
          ready,
          visible: !document.hidden,
          pose: ready ? pose() : null,
        });
        simulator = result.simulator || '';
        sharedStatus.peers = result.peers;
        if (!worldScope.writing && sharedStatus.connection === 'reconnecting') {
          await enqueue(async () => {
            await apply(await request('state?after=' + revision));
            sharedStatus.error = '';
            sharedStatus.connection = 'connected';
          });
        }
        if (result.revision > revision && !worldScope.writing) void refresh();
      } catch (error) {
        simulator = '';
        sharedStatus.connection = 'reconnecting';
        sharedStatus.error = (error as Error).message;
      } finally {
        pulsing = false;
      }
    };
    setInterval(() => {
      if (pulseDue()) void pulse();
    }, 250);
    void pulse();
    window.addEventListener('pagehide', () => {
      void request('leave', {}).catch(() => undefined);
    });
  } catch (error) {
    sharedStatus.connection = 'offline';
    sharedStatus.error = (error as Error).message;
    throw error;
  }
}
let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    await enqueue(async () => {
      await apply(await request('state?after=' + revision));
    });
  } catch (error) {
    sharedStatus.error = (error as Error).message;
    sharedStatus.connection = 'reconnecting';
  } finally {
    refreshing = false;
  }
}
async function stream() {
  while (credential) {
    try {
      const response = await fetch(`/api/colonies/${credential.code}/events`, {
        headers: {
          Authorization: 'Bearer ' + credential.token,
          'X-Colony-Connection': credential.connection,
        },
      });
      if (!response.ok || !response.body) throw Error('Colony connection interrupted.');
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const line = part.split('\n').find((s) => s.startsWith('data: '));
          if (!line) continue;
          const event = JSON.parse(line.slice(6));
          if (event.type === 'changed' && event.revision > revision) void refresh();
          if (event.type === 'pose') {
            const peer = sharedStatus.peers.find((p) => p.id === event.peer.id);
            if (peer) Object.assign(peer, event.peer);
            else sharedStatus.peers.push(event.peer);
          }
          if (event.type === 'depart')
            sharedStatus.peers = sharedStatus.peers.filter((p) => p.id !== event.id);
        }
      }
    } catch {
      /* Pulse reports an actionable error; replay resumes from the durable revision. */
    }
    await wait(1000);
  }
}
