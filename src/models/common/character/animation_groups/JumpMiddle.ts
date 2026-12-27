import { AnimationGroup } from '@babylonjs/core';
import { AnimationGroupInterface } from './AnimationGroupInterface';

export default class JumpMiddle implements AnimationGroupInterface {
  animation: AnimationGroup | null;
  playerId: string;
  weight: number;
  autoPlayLoop: boolean;
  intervalId: number | null;
  name: string;

  constructor(playerId: string) {
    this.playerId = playerId;
    this.weight = 0;
    this.autoPlayLoop = true;
    this.intervalId = null;
    this.name = 'JumpMiddle';
    this.animation = scene.getAnimationGroupByName(this.name + '_' + playerId);
    if (this.animation) this.animation.weight = 0;
  }
}
