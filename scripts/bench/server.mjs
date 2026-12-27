import { createServer } from 'node:http';
import { readFile, stat, realpath } from 'node:fs/promises';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.wasm': 'application/wasm',
};
/** Serve only an immutable production directory; no process-global Vite signal hooks. */
export async function serveBuild(directory) {
  const root = await realpath(path.resolve(directory));
  await readFile(path.join(root, 'index.html'));
  const inside = (name) => name === root || name.startsWith(root + path.sep);
  const server = createServer(async (request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405).end();
        return;
      }
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (pathname.split('/').some((part) => part.startsWith('.'))) {
        response.writeHead(403).end();
        return;
      }
      let filename = path.resolve(root, '.' + pathname);
      if (!inside(filename)) {
        response.writeHead(403).end();
        return;
      }
      filename = await realpath(filename);
      if (!inside(filename)) {
        response.writeHead(403).end();
        return;
      }
      if ((await stat(filename)).isDirectory())
        filename = await realpath(path.join(filename, 'index.html'));
      if (!inside(filename)) {
        response.writeHead(403).end();
        return;
      }
      const data = await readFile(filename);
      response.writeHead(200, {
        'content-type': MIME[path.extname(filename)] ?? 'application/octet-stream',
        'content-length': data.length,
        'cache-control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : data);
    } catch (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 400).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}
