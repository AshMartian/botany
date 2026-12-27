import { mergeConfig } from 'vite';
import base from './vite.config.js';

// Replacing the Vue level during a Babylon spawn can strand the player.
// Keep source watching for manual reloads. Keep the save origin predictable.
export default mergeConfig(base, {
  cacheDir: 'node_modules/.vite-play',
  server: { hmr: false, strictPort: true },
});
