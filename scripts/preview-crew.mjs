// Keep tours and media on a dedicated static origin. Missing files must return 404.
import { preview } from 'vite';
const host = process.argv[2] || '127.0.0.1';
preview({
  configFile: false,
  appType: 'mpa',
  build: { outDir: '.releases/crew-preview' },
  preview: { host, allowedHosts: ['ashbox.tailb01c12.ts.net'], port: 4186, strictPort: true },
}).then((server) => server.printUrls());
