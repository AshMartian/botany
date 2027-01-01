import { startSocial, updateSocialState, socialCommand } from './SocialClient';
import { createSaveClient, readRoomLegacy, type RoomHydrate, type RoomIdentity } from '../saves';
import { hydrateRecords } from '../GameRecords';
import { checkpointActive, gameSaves, setGameSaveClient } from '../GameSaves';
import { sharedActive, worldScope } from './WorldScope';
import { offline, sharedStatus, type PeerPose } from './SharedActions';
import { readonly, ref } from 'vue';
export { sharedStatus } from './SharedActions';

let credential: RoomIdentity | null = null;
let simulator = '';
const pendingCallsign = ref(false);
export const callsignUpdating = readonly(pendingCallsign);
const callsignEpoch = ref(0);
export const callsignContext = readonly(callsignEpoch);
export const callsignDraft = ref<string>();
export const callsignError = ref('');
interface View {
  hydrate: RoomHydrate;
  pose: () => PeerPose['pose'] | null;
}
let view: View | undefined;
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
  return socialCommand(action, input);
}
/** Rename only this authenticated player; world records and inventory are unchanged. */
export async function renameExplorer(value: string): Promise<string> {
  const name = value.trim();
  if (!name || name.length > 24 || /\p{Cc}/u.test(value))
    throw Error('Enter 1–24 characters without line breaks or tabs.');
  if (!credential) throw Error('Join a colony before changing your callsign.');
  if (name === sharedStatus.name) return name;
  if (pendingCallsign.value) throw Error('Callsign update in progress. Try again.');
  const current = credential,
    epoch = callsignEpoch.value;
  pendingCallsign.value = true;
  try {
    const result = await request('profile', { name }).catch((error) => {
      if (error.status === 401) throw error;
      throw Error('Could not update. Press Enter to retry.');
    });
    if (credential !== current) throw Error('Colony changed before the callsign was confirmed.');
    if (result.id !== current.playerId || result.name !== name)
      throw Error('Could not confirm the update. Press Enter to retry.');
    sharedStatus.name = result.name;
    const url = new URL(location.href);
    url.searchParams.set('crew', result.name);
    history.replaceState(history.state, '', url);
    return result.name;
  } finally {
    if (epoch === callsignEpoch.value) pendingCallsign.value = false;
  }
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
    const name = new URL(location.href).searchParams.get('crew') || 'Explorer';
    const joined = await client.joinRoom({
      code,
      name,
      token: localStorage.getItem(sessionKey(code)) ?? undefined,
    });
    const legacy = readRoomLegacy(joined, localStorage);
    localStorage.setItem(sessionKey(code), joined.token);
    setGameSaveClient(client, createSaveClient());
    credential = joined;
    callsignEpoch.value++;
    pendingCallsign.value = false;
    callsignDraft.value = undefined;
    callsignError.value = '';
    sharedStatus.name = joined.playerName ?? name;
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
    const stopConnection = startSocial(joined, (event) => {
      if (!current()) return;
      if (event.type === 'pulse') {
        simulator = event.simulator || '';
        sharedStatus.peers = event.peers;
        sharedStatus.activity = event.activity ?? [];
        if (
          event.revision > (client.roomRevision ?? 0) ||
          sharedStatus.connection === 'reconnecting'
        )
          void refresh();
      }
      if (event.type === 'interrupted') {
        simulator = '';
        sharedStatus.connection = 'reconnecting';
        sharedStatus.error = event.error;
      }
      if (event.type === 'changed' && event.revision > (client.roomRevision ?? 0)) void refresh();
      if (event.type === 'pose') {
        const peer = sharedStatus.peers.find((p) => p.id === event.peer.id);
        if (peer) Object.assign(peer, event.peer);
        else sharedStatus.peers.push(event.peer);
      }
      if (event.type === 'emote') {
        const peer = sharedStatus.peers.find((p) => p.id === event.player);
        if (peer) peer.emote = event.emote ?? null;
      }
      if (event.type === 'depart')
        sharedStatus.peers = sharedStatus.peers.filter((p) => p.id !== event.id);
    });
    const timer = setInterval(() => {
      if (!current()) {
        clearInterval(timer);
        stopConnection();
        if (client === gameSaves() && client.unavailable) offline();
        return;
      }
      updateSocialState({ ready: !!view, visible: !document.hidden, pose: view?.pose() ?? null });
    }, 250);
    window.addEventListener(
      'pagehide',
      () => {
        if (current()) void request('leave', {}).catch(() => undefined);
      },
      { once: true }
    );
  } catch (error) {
    client.close();
    sharedStatus.connection = 'offline';
    sharedStatus.error = (error as Error).message;
    throw error;
  }
}
