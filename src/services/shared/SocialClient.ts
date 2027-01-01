import { reactive } from 'vue';
import type { RoomIdentity } from '../saves';
import type { Appearance, ChatMessage, Emote, EmoteId, OnlinePlayer } from './SocialTypes';
export const socialState = reactive({
  appearance: null as Appearance | null,
  profileReady: false,
  players: [] as OnlinePlayer[],
  messages: [] as ChatMessage[],
  self: '',
  chatOpen: false,
  wheelOpen: false,
  selected: -1,
  error: '',
  emote: null as Emote | null,
  emotePending: false,
});
let worker: Worker | undefined,
  serial = 0;
let socialEpoch = 0;
let appearanceConfirmed = false;
const pending = new Map<
  number,
  {
    resolve: (value: any) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
export function rememberMessage(message: ChatMessage) {
  if (!socialState.messages.some((m) => m.id === message.id)) socialState.messages.push(message);
  socialState.messages.sort((a, b) => a.at - b.at);
  if (socialState.messages.length > 200)
    socialState.messages.splice(0, socialState.messages.length - 200);
}
export function startSocial(identity: RoomIdentity, onEvent: (event: any) => void) {
  stopSocial();
  socialState.self = identity.playerId;
  socialState.players = [];
  socialState.appearance = null;
  socialState.profileReady = false;
  appearanceConfirmed = false;
  socialState.messages = [];
  socialState.error = '';
  worker = new Worker(new URL('./social.worker.ts', import.meta.url), {
    type: 'module',
    name: 'colony-social',
  });
  const activeWorker = worker;
  worker.onmessage = ({ data }) => {
    if (worker !== activeWorker) return;
    if (data.type === 'reply') {
      const request = pending.get(data.serial);
      if (!request) return;
      clearTimeout(request.timer);
      pending.delete(data.serial);
      if (data.error) request.reject(Object.assign(Error(data.error), { status: data.status }));
      else request.resolve(data.result);
    } else {
      if (data.type === 'roster' || data.type === 'social') {
        socialState.players = data.players;
        const own = data.players.find((p: OnlinePlayer) => p.id === socialState.self);
        if (own) {
          socialState.profileReady = true;
          // Our fenced connection is the profile's only writer. A delayed
          // roster echo must not replace a newer acknowledged local edit.
          if (own.appearance && !appearanceConfirmed)
            socialState.appearance = own.appearance;
        }
      }
      if (data.type === 'social') for (const message of data.messages) rememberMessage(message);
      if (data.type === 'chat') rememberMessage(data.message);
      if (data.type === 'emote' && data.player === socialState.self)
        socialState.emote = data.emote ?? null;
      onEvent(data);
    }
  };
  worker.onerror = () => {
    if (worker !== activeWorker) return;
    onEvent({ type: 'interrupted', error: 'Multiplayer worker stopped. Reconnect to continue.' });
    stopSocial();
  };
  worker.postMessage({ type: 'start', identity });
  return () => {
    if (worker === activeWorker) stopSocial();
  };
}
export function updateSocialState(state: unknown) {
  if (socialState.emote && socialState.emote.at + socialState.emote.duration < Date.now())
    socialState.emote = null;
  worker?.postMessage({ type: 'state', state });
}
export function stopSocial() {
  socialEpoch++;
  worker?.postMessage({ type: 'stop' });
  worker?.terminate();
  worker = undefined;
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(Error('Colony connection closed.'));
  }
  pending.clear();
  socialState.chatOpen = socialState.wheelOpen = false;
  socialState.emote = null;
  socialState.emotePending = false;
}
export function socialCommand(action: string, input: unknown): Promise<any> {
  if (!worker) return Promise.reject(Error('Reconnect before sending.'));
  const id = ++serial;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error('Reply unconfirmed. Try again.'));
    }, 14000);
    pending.set(id, { resolve, reject, timer });
    worker!.postMessage({ type: 'command', serial: id, action, input });
  });
}
export async function performEmote(id: EmoteId | null) {
  if (socialState.emotePending) return;
  const epoch = socialEpoch;
  socialState.emotePending = true;
  try {
    const result = await socialCommand('emote', { id });
    if (epoch !== socialEpoch) return;
    socialState.emote = result.emote ?? null;
    socialState.wheelOpen = false;
    socialState.error = '';
  } catch (error) {
    if (epoch === socialEpoch) socialState.error = (error as Error).message;
  } finally {
    if (epoch === socialEpoch) socialState.emotePending = false;
  }
}
export function emoteSlot(x: number, y: number): number {
  if (Math.hypot(x, y) < 0.35) return -1;
  return Math.round(((Math.atan2(x, -y) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 3)) % 6;
}

let appearanceQueue: Promise<unknown> = Promise.resolve();
export function savePersonalAppearance(
  changes: Appearance,
  fallback: Appearance
): Promise<Appearance> {
  const epoch = socialEpoch;
  const operation = appearanceQueue
    .catch(() => undefined)
    .then(async () => {
      if (epoch !== socialEpoch) throw Error('Colony connection changed.');
      if (!socialState.profileReady) throw Error('Robot design is still loading. Try again.');
      const before = { ...(socialState.appearance ?? fallback) };
      const appearance = { ...before, ...changes };
      await socialCommand('appearance', { appearance });
      if (epoch !== socialEpoch) throw Error('Colony connection changed.');
      socialState.appearance = appearance;
      appearanceConfirmed = true;
      return before;
    });
  appearanceQueue = operation;
  return operation;
}

/** Public diagnostic observation only: never expose resume or connection credentials. */
export function socialSnapshot() {
  return {
    self: socialState.self,
    players: socialState.players.map((p) => ({ id: p.id, name: p.name })),
    messages: socialState.messages.map((m) => ({
      id: m.id,
      at: m.at,
      channel: m.channel,
      sender: m.sender,
      name: m.name,
      text: m.text,
      ...(m.target ? { target: m.target, targetName: m.targetName } : {}),
      ...(m.kind === 'agent-control' && m.control
        ? { kind: m.kind, control: { ...m.control } }
        : {}),
    })),
    emote: socialState.emote ? { ...socialState.emote } : null,
  };
}
