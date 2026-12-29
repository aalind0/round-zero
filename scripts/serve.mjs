// Tiny static server for the local page. Serves only site/ (at /) and research/origin-stories/ (at /research/),
// so nothing else in the project, private/ included, is reachable.
// Usage: node scripts/serve.mjs [port]   (default: research/firm.json project.port, else 8123; bound to 127.0.0.1)

import { createServer } from 'http';
import { readFileSync } from 'fs';
import { readFile, stat } from 'fs/promises';
import { join, dirname, normalize, extname, sep } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MOUNTS = [
  ['/research/', join(ROOT, 'research', 'origin-stories')],
  ['/', join(ROOT, 'site')],
];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
};
const firmPort = (() => { try { return JSON.parse(readFileSync(join(ROOT, 'research', 'firm.json'), 'utf8')).project.port; } catch (e) { return null; } })();
const port = Number(process.argv[2]) || Number(firmPort) || 8123;

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const [prefix, base] = MOUNTS.find(([p]) => path.startsWith(p));
    const file = normalize(join(base, path.slice(prefix.length)));
    if (file !== base && !file.startsWith(base + sep)) throw new Error('outside');
    if (!(await stat(file)).isFile()) throw new Error('not a file');
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(await readFile(file));
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
