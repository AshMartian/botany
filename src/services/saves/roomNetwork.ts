import type { JoinRoom, RoomIdentity, RoomKind } from './roomProtocol';
import type { Patch, Update } from './roomRecords';

const endpoint = '/api/colonies';
export class Rejected extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'RoomRejected';
  }
}
export interface Lease extends Update {
  fence: number;
}

async function request(path: string, body?: string, identity?: RoomIdentity) {
  const response = await fetch(endpoint + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(identity
        ? { Authorization: 'Bearer ' + identity.token, 'X-Colony-Connection': identity.connection }
        : {}),
    },
    body,
    signal: AbortSignal.timeout(12000),
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500 && data?.rejected === true)
      throw new Rejected(response.status, String(data.error ?? 'Colony request rejected.'));
    throw Error('Colony service unavailable.');
  }
  return data;
}

export class RoomNetwork {
  private constructor(
    readonly identity: RoomIdentity,
    readonly resumed: boolean
  ) {}
  static async join({ code, token, name }: JoinRoom) {
    if (
      (code !== undefined && !/^[A-Z2-9]{8}$/.test(code)) ||
      (token !== undefined && (!code || !token))
    )
      throw Error('Invalid room credentials.');
    const health = await request('/health');
    if (health?.workerSaves !== 2 || health.social !== 1 || health.localActivity !== 1)
      throw Error('Update the colony host before joining.');
    const connection = crypto.randomUUID();
    const data = await request(
      code ? '/' + code + '/join' : '',
      JSON.stringify({ workerSaves: 2, localActivity: 1, name, connection, token })
    );
    if (
      data?.workerSaves !== 2 ||
      data.localActivity !== 1 ||
      data.social !== 1 ||
      data.connection !== connection ||
      (code && data.code !== code) ||
      !/^[A-Z2-9]{8}$/.test(data.code) ||
      !/^crew_[a-f0-9]{24}$/.test(data.playerId) ||
      !/^[\w-]{32}$/.test(data.token) ||
      (token && token !== data.token) ||
      typeof data.name !== 'string' ||
      data.name.length > 40 ||
      !Number.isFinite(data.spawn?.x) ||
      !Number.isFinite(data.spawn?.z)
    )
      throw Error('Invalid colony connection.');
    return new RoomNetwork(
      Object.freeze({
        code: data.code,
        playerId: data.playerId,
        name: data.name,
        playerName: typeof data.playerName === 'string' ? data.playerName : undefined,
        token: data.token,
        connection,
        spawn: Object.freeze({ x: data.spawn.x, z: data.spawn.z }),
      }),
      !!token
    );
  }
  private closed = false;
  close() {
    this.closed = true;
  }
  private send(path: string, body?: string) {
    if (this.closed) throw Error('Room connection closed.');
    return request('/' + this.identity.code + '/' + path, body, this.identity);
  }
  state(after: number): Promise<Update> {
    return this.send('state?after=' + after);
  }
  begin(after: number, kind: RoomKind): Promise<Lease> {
    return this.send(
      'begin',
      JSON.stringify({ region: 'home', after, kind, wait: kind !== 'tick' })
    );
  }
  async release(fence: number) {
    await this.send('release', JSON.stringify({ fence }));
  }
  async commit(fence: number, base: number, patches: Patch[]) {
    const requestId = crypto.randomUUID();
    const body = JSON.stringify({ region: 'home', fence, base, requestId, patches });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const reply = await this.send('commit', body);
        if (
          reply?.requestId === requestId &&
          typeof reply.replay === 'boolean' &&
          (reply.revision === base || reply.revision === base + 1)
        )
          return { revision: reply.revision as number, replay: reply.replay as boolean };
      } catch (error) {
        // A rejection on retry says nothing about the first submission. A
        // matching receipt is the only way out after any ambiguous response.
        if (!attempt && error instanceof Rejected) throw error;
      }
    }
    throw Error('Unknown colony save outcome.');
  }
}
