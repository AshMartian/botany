import { gameplayCode } from '@/models/playerSelf/GameplayKeyboard';

export function placementTurnKey(event: KeyboardEvent) {
  if (gameplayCode(event) === 'KeyR') return Math.PI / 4;
}
