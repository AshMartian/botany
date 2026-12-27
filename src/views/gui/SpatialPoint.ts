import type WorldBuildIcon from './WorldBuildIcon.vue';
import type { AbstractMesh } from '@babylonjs/core';
export interface SpatialPoint {
  id: string;
  label: string;
  icon?: InstanceType<typeof WorldBuildIcon>['$props']['name'];
  x: number;
  z: number;
  y?: number;
  world?: boolean;
  radius?: number;
  room?: number;
  detail?: string;
  disabled?: boolean;
  meshes?: readonly AbstractMesh[];
}
