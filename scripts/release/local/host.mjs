// Bundled by install.sh so npm ci in the checkout cannot interrupt a running game.
import { createServer } from 'node:http';
import { realpathSync } from 'node:fs';
import sirv from 'sirv';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createColonies } from '../../../src/server/colonies.mjs';

const [root, port] = process.argv.slice(2);
const colonies = createColonies(process.env.TERRAFORM_COLONY_DB ?
  { filename: process.env.TERRAFORM_COLONY_DB } : Number(port) === 14175 ? {} : { filename: ':memory:' });
const nativeRoot =
  process.env.TERRAFORM_NATIVE_ROOT || join(homedir(), '.local/share/terraform-native/current');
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
          name.startsWith('/assets/') || name.startsWith('/releases/')
            ? 'public,max-age=31536000,immutable'
            : 'no-cache'
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    });
    mounts.set(link, { path, serve });
  }
  return mounts.get(link).serve;
}
createServer(async (req, res) => {
  if (await colonies.handle(req,res)) return;
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  if (req.url === '/native') return res.writeHead(308, { Location: '/native/' }).end();
  if (req.url.startsWith('/native/')) {
    try {
      const pathname = decodeURIComponent(req.url.split('?')[0]);
      if (
        pathname.includes('\\') ||
        pathname.split('/').some((p) => p === '..' || p.startsWith('.'))
      )
        return res.writeHead(403).end();
      req.url = req.url.slice('/native'.length);
      return mount(nativeRoot)(req, res, () => res.writeHead(404).end());
    } catch {
      return res.writeHead(404).end();
    }
  }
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
