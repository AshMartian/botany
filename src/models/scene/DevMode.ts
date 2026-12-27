import { Settings } from '@/models/storage/Settings';

/** Developer tooling must never become a production runtime dependency. */
export default class DevMode {
  private readonly scene = globalThis.scene;
  private opening: Promise<void> | null = null;
  private opened = false;

  constructor() {
    if (import.meta.env.DEV && Settings.getValueByName('dev_mode')) {
      void this.enabled();
    }
  }

  enabled(): Promise<void> {
    if (import.meta.env.DEV) {
      if (this.opened || !this.scene || this.scene.isDisposed) return Promise.resolve();
      if (this.opening) return this.opening;
      this.opening = import('@babylonjs/inspector')
        .then(({ Inspector }) => {
          const globalRoot = document.body;
          if (!globalRoot || this.scene.isDisposed || globalThis.scene !== this.scene) return;
          Inspector.Show(this.scene, { overlay: true, globalRoot });
          this.opened = true;
        })
        .catch((error) => console.warn('Inspector load skipped:', error))
        .finally(() => {
          this.opening = null;
        });
      return this.opening;
    }
    return Promise.resolve();
  }
}
