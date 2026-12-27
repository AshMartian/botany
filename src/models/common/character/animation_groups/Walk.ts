import { AnimationGroup } from '@babylonjs/core';
import { AnimationGroupInterface } from './AnimationGroupInterface';

export default class Walk implements AnimationGroupInterface {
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
    this.name = 'Walk';
    this.animation = scene.getAnimationGroupByName(this.name + '_' + playerId);
    if (!this.animation) return;
    this.animation.weight = 0;
    // The shipped 28-frame walk holds the initial pose for two samples,
    // then snaps back there from a trailing ankle at the loop boundary.
    // Interpolate from the final pose through that hold on the instance only.
    for (const track of this.animation.targetedAnimations) {
      const keys = track.animation.getKeys();
      if (keys.length !== 29) continue;
      track.animation = track.animation.clone();
      track.animation.setKeys([{ ...keys[0], value: keys[28].value }, ...keys.slice(3)]);
    }
  }
}
