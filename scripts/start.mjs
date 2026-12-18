// npm start: בונה אם צריך, מגיש את dist על 127.0.0.1 בלבד תחת /home-design/, ופותח דפדפן.
import { createServer } from 'node:http';
import { existsSync, statSync, readdirSync, createReadStream } from 'node:fs';
import { join, dirname, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync, spawn } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const BASE = '/home-design/';
const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 4173);
const args = process.argv.slice(2);
const noOpen = args.includes('--no-open') || !!process.env.CI;

function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'vendor' || entry.name === 'node_modules') continue;
    const p = join(dir, entry.name);
    newest = Math.max(newest, entry.isDirectory() ? newestMtime(p) : statSync(p).mtimeMs);
  }
  return newest;
}

function needsBuild() {
  const index = join(dist, 'index.html');
  if (!existsSync(index)) return true;
  const built = statSync(index).mtimeMs;
  const sources = [join(root, 'src'), join(root, 'public')].map(newestMtime);
  for (const f of ['index.html', 'vite.config.ts', 'package.json']) sources.push(statSync(join(root, f)).mtimeMs);
  return Math.max(...sources) > built;
}

if (args.includes('--build') || needsBuild()) {
  console.log('בונה את האפליקציה...');
  const r = spawnSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
};

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}`);
  let path = decodeURIComponent(url.pathname);
  if (path === '/' || path === BASE.slice(0, -1)) {
    res.writeHead(302, { Location: BASE });
    return res.end();
  }
  if (!path.startsWith(BASE)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('לא נמצא. האפליקציה נמצאת תחת ' + BASE);
  }
  path = path.slice(BASE.length) || 'index.html';
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(dist, path));
  if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
    // כמו ב-GitHub Pages: אין fallback ל-index.html
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('לא נמצא');
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
    'Content-Length': statSync(file).size,
    'Cache-Control': 'no-cache',
  });
  createReadStream(file).pipe(res);
});

server.listen(PORT, HOST, () => {
  const address = `http://${HOST}:${PORT}${BASE}`;
  console.log(`הבית שלנו זמין בכתובת ${address}`);
  console.log('לעצירה: Ctrl+C');
  if (!noOpen) {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
    const cmdArgs = process.platform === 'win32' ? ['/c', 'start', '', address] : [address];
    try {
      spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
    } catch {
      /* אין דפדפן זמין: הכתובת כבר הודפסה */
    }
  }
});
