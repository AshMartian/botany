import { EMOTES, type ChatMessage, type OnlinePlayer, type EmoteId } from './SocialTypes';
type ChatDraft = Pick<ChatMessage, 'channel' | 'text' | 'target' | 'kind' | 'control'>;
export function chatCommand(
  value: string,
  channel: ChatMessage['channel'],
  players: OnlinePlayer[]
): ChatDraft | { emote: EmoteId } {
  let text = value.trim(),
    target: string | undefined;
  if (/^\/(w|dm|goal)\s/i.test(text)) {
    const match = /^\/(?:w|dm|goal)\s+(?:"([^"]+)"|(\S+))\s+(.+)$/i.exec(text);
    if (!match) throw Error('Use /w "Callsign" message, or /w player-id message.');
    const name = match[1] || match[2];
    const exactId = players.find((p) => p.id === name);
    const matches = exactId
      ? [exactId]
      : players.filter((p) => p.name.toLowerCase() === name.toLowerCase());
    if (matches.length !== 1)
      throw Error(
        matches.length
          ? 'Callsign shared by several explorers. Choose their player ID.'
          : 'Explorer is offline.'
      );
    target = matches[0].id;
    channel = 'dm';
    if (/^\/goal\s/i.test(text)) {
      const objective = match[3].trim();
      const control =
        objective === '--pause'
          ? { action: 'pause' as const }
          : objective === '--resume'
            ? { action: 'resume' as const }
            : { action: 'set-goal' as const, objective };
      return { channel: 'dm', target, kind: 'agent-control', control, text: objective };
    }
    text = match[3];
  } else if (/^\/(global|local)(?:\s|$)/i.test(text)) {
    const match = /^\/(global|local)\s*(.*)$/i.exec(text)!;
    channel = match[1].toLowerCase() as 'global' | 'local';
    text = match[2];
  } else if (/^\/emote\s/i.test(text)) {
    const id = text.slice(7).trim().toLowerCase();
    const emote = EMOTES.find((e) => e.id === id);
    if (!emote) throw Error('Emotes: wave, nod, dance, sit, moonwalk, cheer.');
    return { emote: emote.id };
  } else if (text.startsWith('/'))
    throw Error(
      'Commands: /global, /local, /w "Callsign" message, /emote wave, /goal Callsign objective.'
    );
  return { channel, text, target };
}
