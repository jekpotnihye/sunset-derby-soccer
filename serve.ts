// Tiny static dev server for Sunset Derby (Node 22, standard library
// only). Serves game/ on http://localhost:8080 so the game can be
// play-tested in a desktop browser with no build step. Development
// convenience only; the submitted game is the static files in game/.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('game', import.meta.url)));
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};

createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname);
  const rel = normalize(urlPath).replace(/^[/\\]+/, '');
  const file = resolve(join(root, rel === '' ? 'index.html' : rel));
  if (!file.startsWith(root + sep) && file !== root) { res.writeHead(403); res.end(); return; }
  let target = file;
  try {
    if (statSync(target).isDirectory()) target = join(target, 'index.html');
  } catch { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': types[extname(target)] || 'application/octet-stream' });
  createReadStream(target).pipe(res);
}).listen(8080, () => console.log('Sunset Derby at http://localhost:8080'));
