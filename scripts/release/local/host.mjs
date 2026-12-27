// Bundled by install.sh so npm ci in the checkout cannot interrupt a running game.
import { createServer } from 'node:http';
import { realpathSync } from 'node:fs';
import sirv from 'sirv';

const [root, port] = process.argv.slice(2);
const mounts = new Map();
function mount(link) {
  const path = realpathSync(link);
  if (mounts.get(link)?.path !== path) {
    const serve = sirv(path, {
      etag: true,
      gzip: true,
      setHeaders(res, name) {
        res.setHeader(
          'Cache-Control',
          name.startsWith('/assets/') ? 'public,max-age=31536000,immutable' : 'no-cache'
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    });
    mounts.set(link, { path, serve });
  }
  return mounts.get(link).serve;
}
createServer((req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  try {
    mount(root)(req, res, () => {
      // An open tab can still request a hashed chunk from the preceding build.
      if (req.url.startsWith('/assets/')) {
        try {
          return mount(root + '.previous')(req, res);
        } catch {
          /* First install. */
        }
      }
      res.writeHead(404).end();
    });
  } catch (error) {
    console.error(error.message);
    res.writeHead(503).end();
  }
}).listen(Number(port), '127.0.0.1');
