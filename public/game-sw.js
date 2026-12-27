// Keep game assets and terrain on the browser's normal HTTP cache path.
// A failed navigation should explain how to reconnect, never launch a stale build.
const home = new URL(self.registration.scope);
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (
    url.origin !== home.origin ||
    (url.pathname !== home.pathname && url.pathname !== home.pathname + 'index.html')
  )
    return;
  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(
          `<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Terraform Together</title>
<style>
body{background:#091521;color:#f2e4ce;font:18px/1.5 system-ui;margin:12vh auto;padding:24px;max-width:28em}
a{display:inline-block;padding:14px 24px;border-radius:12px;background:#f2e4ce;color:#091521}
</style>
<h1>Terraform Together</h1>
<p>The game server is unreachable. Check your network or VPN connection and try again.</p>
<a href="">Try again</a></html>`,
          {
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          }
        )
    )
  );
});
