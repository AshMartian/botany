export const EMOTES = [
  { id: 'wave', label: 'Wave', glyph: '✋' },
  { id: 'nod', label: 'Nod', glyph: '✓' },
  { id: 'dance', label: 'Dance', glyph: '♫' },
  { id: 'sit', label: 'Sit', glyph: '⌑' },
  { id: 'moonwalk', label: 'Moonwalk', glyph: '☾' },
  { id: 'cheer', label: 'Cheer', glyph: '★' },
] as const;
export type EmoteId = (typeof EMOTES)[number]['id'];
export interface Emote {
  id: EmoteId;
  serial: string;
  at: number;
  duration: number;
}
export type Appearance = Record<string, string | number>;
export interface OnlinePlayer {
  id: string;
  name: string;
  appearance?: Appearance;
}
export type AgentControl =
  | { action: 'set-goal'; objective: string }
  | { action: 'pause' | 'resume' };
export interface ChatMessage {
  kind?: 'agent-control';
  control?: AgentControl;
  id: string;
  at: number;
  channel: 'global' | 'local' | 'dm';
  sender: string;
  name: string;
  text: string;
  target?: string;
  targetName?: string;
}
export interface ActivityPose {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  chart?: 'raster' | 'north' | 'south';
}
