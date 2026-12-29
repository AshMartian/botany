import type { Page } from '@playwright/test';

// On the flat terrain fixture 0.13 radians aims about 12 m ahead, inside
// placement reach with room to turn clear of the excavated sector.
export function aimFieldKit(page: Page) {
  // Pointer lock can reset the camera between cancellations. Keep the seeded
  // bearing stable while the game computes the real ray, support and recovery.
  return page.evaluateHandle(() => {
    const head = window.scene.meshes.find((mesh) => mesh.name.startsWith('playerHead_'))!;
    const foot = window.scene.meshes.find((mesh) => mesh.name.startsWith('playerFoot_'))!;
    const target = { pitch: 0.13, yaw: 0 };
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const buildings = stores.get('building');
    window.scene.onBeforeRenderObservable.add(() => {
      if (!buildings.isPlacing || buildings.worldBuild) return;
      head.rotation.x = target.pitch;
      foot.rotation.y = target.yaw;
    });
    return target;
  });
}
