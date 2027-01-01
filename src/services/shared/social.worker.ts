import type { PeerPose } from './SharedActions';
import type { RoomIdentity } from '../saves';
// Network decoding and reconnects run outside the render/input thread. No durable
// game record is stored here: the save worker remains its sole browser owner.
let identity: RoomIdentity;
let state: { ready: boolean; visible: boolean; pose: PeerPose['pose'] | null } = {
  ready: false,
  visible: false,
  pose: null,
};
let stopped = false,
  lastPose = '',
  lastPulse = 0,
  pulsing = false;
let lastVisible: boolean | undefined;
const lifetime = new AbortController();
function normalizeEmote(value: any) {
  if (!value?.serverTime) return value;
  const convert = (peer: any) => {
    if (peer?.emote)
      peer.emote = { ...peer.emote, at: Date.now() - (value.serverTime - peer.emote.at) };
  };
  convert(value);
  convert(value.peer);
  for (const peer of value.peers ?? []) convert(peer);
  return value;
}
const post = (value: any) => {
  normalizeEmote(value);
  if (value.type === 'reply') normalizeEmote(value.result);
  self.postMessage(value);
};
async function request(action: string, input?: unknown) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  lifetime.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 12000);
  try {
    const response = await fetch(`/api/colonies/${identity.code}/${action}`, {
      method: input === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + identity.token,
        'X-Colony-Connection': identity.connection,
      },
      body: input === undefined ? undefined : JSON.stringify(input),
      signal: controller.signal,
    });
    const data = await response.json();
    if (!response.ok)
      throw Object.assign(Error(data.error || 'Colony connection interrupted.'), {
        status: response.status,
      });
    return data;
  } finally {
    clearTimeout(timer);
    lifetime.signal.removeEventListener('abort', abort);
  }
}

async function pulse(force = false) {
  if (pulsing || stopped) return;
  // Ignore sub-centimetre physics noise when deciding whether to use the
  // moving4Hz path. Heartbeats still carry the latest unrounded position.
  const pose = state.pose;
  const packed = JSON.stringify({
    ...state,
    pose: pose
      ? {
          x: Math.round(pose.x * 50),
          y: Math.round(pose.y * 50),
          z: Math.round(pose.z * 50),
          yaw: Math.round(pose.yaw * 50),
          chart: pose.chart,
        }
      : null,
  });
  if (
    !force &&
    state.visible === lastVisible &&
    (state.visible
      ? packed === lastPose && performance.now() - lastPulse < 1000
      : performance.now() - lastPulse < 4000)
  )
    return;
  pulsing = true;
  lastPulse = performance.now();
  lastPose = packed;
  lastVisible = state.visible;
  try {
    post({ type: 'pulse', ...(await request('pulse', state)) });
  } catch (error) {
    if (!stopped) post({ type: 'interrupted', error: (error as Error).message });
  } finally {
    pulsing = false;
  }
}
async function stream() {
  while (!stopped) {
    const streamAbort = new AbortController();
    const close = () => streamAbort.abort();
    lifetime.signal.addEventListener('abort', close, { once: true });
    try {
      const response = await fetch(`/api/colonies/${identity.code}/events`, {
        headers: {
          Authorization: 'Bearer ' + identity.token,
          'X-Colony-Connection': identity.connection,
        },
        signal: streamAbort.signal,
      });
      if (!response.ok || !response.body) throw Error('Colony connection interrupted.');
      // Subscribe before replay so messages racing a reconnect cannot disappear.
      post({ type: 'social', ...(await request('social')) });
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done || stopped) break;
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > 512000) throw Error('Colony event too large.');
          const parts = buffer.split('\n\n');
          buffer = parts.pop() || '';
          for (const part of parts) {
            const line = part.split('\n').find((s) => s.startsWith('data: '));
            if (line) post(JSON.parse(line.slice(6)));
          }
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    } catch {
      /* Pulse owns connection recovery feedback. */
    } finally {
      streamAbort.abort();
      lifetime.signal.removeEventListener('abort', close);
    }
    if (!stopped) await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}
let timer: ReturnType<typeof setInterval>;
self.onmessage = async ({ data }) => {
  if (data.type === 'start') {
    identity = data.identity;
    timer = setInterval(() => void pulse(), 250);
    void pulse(true);
    void stream();
  } else if (data.type === 'state') state = data.state;
  else if (data.type === 'stop') {
    stopped = true;
    clearInterval(timer);
    lifetime.abort();
    self.close();
  } else if (data.type === 'command') {
    try {
      post({ type: 'reply', serial: data.serial, result: await request(data.action, data.input) });
    } catch (error) {
      post({
        type: 'reply',
        serial: data.serial,
        error: (error as Error).message,
        status: (error as { status?: number }).status,
      });
    }
  }
};
