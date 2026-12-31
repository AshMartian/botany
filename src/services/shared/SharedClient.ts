import { createSaveClient, readRoomLegacy, type RoomHydrate, type RoomIdentity } from '../saves';
import { hydrateRecords } from '../GameRecords';
import { checkpointActive, gameSaves, setGameSaveClient } from '../GameSaves';
import { sharedActive, worldScope } from './WorldScope';
import { offline, sharedStatus, type PeerPose } from './SharedActions';
export { sharedStatus } from './SharedActions';

let credential: RoomIdentity | null = null;
let simulator = '';
interface View {
  hydrate: RoomHydrate;
  pose: () => PeerPose['pose'] | null;
}
let view: View | undefined;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sessionKey = (code: string) => 'terraform-shared-session-' + code;
export function bindSharedView(callbacks: View) {
  view = callbacks;
  return () => {
    if (callbacks === view) view = undefined;
  };
}
export function sharedSimulationOwner() {
  return (
    !checkpointActive() &&
    (!sharedActive() ||
      (!!view &&
        !document.hidden &&
        simulator === credential?.playerId &&
        sharedStatus.connection === 'connected'))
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
export async function connectColony(code?: string, name = 'Explorer') {
  const client = createSaveClient();
  try {
    const result = await client.joinRoom({
      code,
      name,
      token: code ? (localStorage.getItem(sessionKey(code)) ?? undefined) : undefined,
    });
    localStorage.setItem(sessionKey(result.code), result.token);
    return result;
  } finally {
    client.close();
  }
}
export async function prepareSharedColony() {
  if (!sharedActive()) return;
  if (!worldScope.code) throw Error('Invalid colony code.');
  const client = createSaveClient();
  try {
    const code = worldScope.code;
    const joined = await client.joinRoom({
      code,
      name: new URL(location.href).searchParams.get('crew') || 'Explorer',
      token: localStorage.getItem(sessionKey(code)) ?? undefined,
    });
    const legacy = readRoomLegacy(joined, localStorage);
    localStorage.setItem(sessionKey(code), joined.token);
    setGameSaveClient(client, createSaveClient());
    credential = joined;
    sharedStatus.name = joined.name;
    await hydrateRecords('device');
    await client.initializeRoom(legacy, async (change, owner) => {
      if (gameSaves() !== client) throw Error('Save connection changed.');
      if (change.reset || change.stores.includes('game-json')) await hydrateRecords('room', owner);
      await view?.hydrate(change, owner);
      sharedStatus.savedRevision = change.revision;
    });
    sharedStatus.connection = 'connected';
    const current = () => client === gameSaves() && credential === joined && !client.unavailable;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || !current() || !view || checkpointActive()) return;
      refreshing = true;
      try {
        await client.refreshRoom();
        if (current() && sharedStatus.connection === 'reconnecting') {
          sharedStatus.error = '';
          sharedStatus.connection = 'connected';
        }
      } catch {
        if (client === gameSaves()) offline();
      } finally {
        refreshing = false;
      }
    };
    void stream(joined, current, refresh);
    let pulsing = false,
      lastPulse = 0,
      lastPose = '';
    const pulseDue = () => {
      const current = view?.pose() ?? null;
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
          ready: !!view,
          visible: !document.hidden,
          pose: view?.pose() ?? null,
        });
        if (!current()) return;
        simulator = result.simulator || '';
        sharedStatus.peers = result.peers;
        if (
          result.revision > (client.roomRevision ?? 0) ||
          sharedStatus.connection === 'reconnecting'
        )
          void refresh();
      } catch (error) {
        if (!current()) return;
        simulator = '';
        sharedStatus.connection = 'reconnecting';
        sharedStatus.error = (error as Error).message;
      } finally {
        pulsing = false;
      }
    };
    const timer = setInterval(() => {
      if (!current()) {
        clearInterval(timer);
        if (client === gameSaves() && client.unavailable) offline();
        return;
      }
      if (pulseDue()) void pulse();
    }, 250);
    void pulse();
    window.addEventListener('pagehide', () => {
      if (current()) void request('leave', {}).catch(() => undefined);
    });
  } catch (error) {
    client.close();
    sharedStatus.connection = 'offline';
    sharedStatus.error = (error as Error).message;
    throw error;
  }
}
async function stream(
  credential: RoomIdentity,
  current: () => boolean,
  refresh: () => Promise<void>
) {
  while (current()) {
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
        if (done || !current()) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const part of parts) {
          const line = part.split('\n').find((s) => s.startsWith('data: '));
          if (!line) continue;
          const event = JSON.parse(line.slice(6));
          if (event.type === 'changed' && event.revision > (gameSaves().roomRevision ?? 0))
            void refresh();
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
