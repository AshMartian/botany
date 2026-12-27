export const uniforms: Record<string, string>;
export interface CrewRecipe {
  id: string;
  number: number;
  file: string;
  role: string;
  uniform: string;
  profile: string;
  hairStyle: string;
  pack: string;
  pattern: string;
  torso: string;
  shoulder: string;
  shell: string;
  panel: string;
  joint: string;
  trim: string;
  signal: string;
  accent: string;
  hair: string;
  skin: string;
  height: number;
  width: number;
  cut: string;
  face: Record<string, number>;
}
export function resident(seed: string, index: number, role?: string): CrewRecipe;
export function dress(source: Uint8Array, recipe: CrewRecipe): Uint8Array<ArrayBuffer>;
export function inspect(source: Uint8Array): {
  model: { animations: { name: string }[] };
  end: number;
};

export const catalog: Record<
  'profile' | 'hairStyle' | 'torso' | 'shoulder' | 'pack' | 'pattern',
  string[]
>;
export function tones(r: CrewRecipe): Record<string, string>;
export function visible(part: string, r: CrewRecipe): boolean;

export const eclipse: Pick<
  CrewRecipe,
  | 'torso'
  | 'shoulder'
  | 'pack'
  | 'pattern'
  | 'uniform'
  | 'shell'
  | 'panel'
  | 'accent'
  | 'signal'
  | 'trim'
  | 'joint'
>;
