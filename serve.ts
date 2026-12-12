// serve.ts — a small static server for game/ (Node 22, standard library only),
// so Emberwick can be played locally with no build step:
//
//   node serve.ts                 # http://localhost:8080
//   node serve.ts --port 9000     # another port (8080 busy? see below)
//   node serve.ts --quiet         # no per-request log lines
//
// What it does, and only this:
//   - serves files under game/ and nothing outside it (decoded, normalised
//     paths are checked against the root before any file is touched);
//   - sends the MIME types a browser game needs, with charset on text;
//   - revalidates instead of blindly re-downloading: each file carries an
//     ETag (size + mtime) and Cache-Control: no-cache, so an edited module
//     is picked up on reload while an unchanged one answers 304;
//   - answers HEAD like GET without a body, refuses other methods with 405;
//   - if the requested port is taken, walks upward a few ports and says so,
//     rather than dying with EADDRINUSE mid-playtest;
//   - binds 127.0.0.1 only. It is a development convenience, not a web
//     server for the internet: no TLS, no auth, no directory listings.
import { createReadStream, statSync, type Stats } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('./game', import.meta.url)));

// --- arguments ---------------------------------------------------------------

interface Options {
  port: number;
  quiet: boolean;
}

function parseArgs(argv: string[]): Options {
  let port = 8080;
  let quiet = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--quiet' || arg === '-q') {
      quiet = true;
    } else if (arg === '--port' || arg === '-p') {
      const value = Number(argv[++i]);
      if (Number.isInteger(value) && value > 0 && value < 65536) port = value;
      else console.error(`serve.ts: ignoring invalid port "${argv[i] ?? ''}", keeping ${port}`);
    } else if (arg === '--help' || arg === '-h') {
      console.log('usage: node serve.ts [--port N] [--quiet]');
      console.log('serves game/ on http://localhost:8080 (walking up if busy)');
      process.exit(0);
    } else {
      console.error(`serve.ts: ignoring unknown argument "${arg}" (try --help)`);
    }
  }
  return { port, quiet };
}

const options = parseArgs(process.argv.slice(2));

// --- content types -----------------------------------------------------------

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
};

const mimeOf = (file: string): string =>
  MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';

// --- responses -----------------------------------------------------------------

// The game loads only its own files, so say so: a strict CSP here mirrors
// the offline promise and catches an accidental external reference in dev.
const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
};

function sendText(response: ServerResponse, status: number, body: string, extra: Record<string, string> = {}): void {
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    ...extra,
  });
  response.end(body);
}

const etagOf = (stats: Stats): string => `"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`;

function isFresh(request: IncomingMessage, etag: string, stats: Stats): boolean {
  const noneMatch = request.headers['if-none-match'];
  if (typeof noneMatch === 'string') {
    return noneMatch.split(',').some((tag) => tag.trim() === etag || tag.trim() === '*');
  }
  const since = request.headers['if-modified-since'];
  if (typeof since === 'string') {
    const parsed = Date.parse(since);
    // HTTP dates carry one-second precision; compare at that granularity.
    if (!Number.isNaN(parsed)) return Math.floor(stats.mtimeMs / 1000) * 1000 <= parsed;
  }
  return false;
}

// --- request handling -----------------------------------------------------------

function handle(request: IncomingMessage, response: ServerResponse): void {
  const started = Date.now();
  const method = request.method ?? 'GET';
  const log = (status: number): void => {
    if (!options.quiet) {
      console.log(`${method} ${request.url ?? '/'} -> ${status} (${Date.now() - started}ms)`);
    }
  };

  if (method !== 'GET' && method !== 'HEAD') {
    sendText(response, 405, 'method not allowed\n', { allow: 'GET, HEAD' });
    log(405);
    return;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
  } catch {
    sendText(response, 400, 'bad request\n');
    log(400);
    return;
  }
  if (pathname.includes('\0')) {
    sendText(response, 400, 'bad request\n');
    log(400);
    return;
  }
  // A directory URL means its index page; anything else is a literal file.
  if (pathname.endsWith('/')) pathname += 'index.html';

  const file = resolve(join(root, normalize(pathname)));
  if (file !== root && !file.startsWith(root + sep)) {
    sendText(response, 403, 'forbidden\n');
    log(403);
    return;
  }

  let stats: Stats;
  try {
    stats = statSync(file);
    if (!stats.isFile()) throw new Error('not a file');
  } catch {
    sendText(response, 404, `not found: ${pathname}\n`);
    log(404);
    return;
  }

  const etag = etagOf(stats);
  const headers: Record<string, string> = {
    ...SECURITY_HEADERS,
    'content-type': mimeOf(file),
    etag,
    'last-modified': stats.mtime.toUTCString(),
    // Revalidate every load: edits show immediately, unchanged files are 304.
    'cache-control': 'no-cache',
  };

  if (isFresh(request, etag, stats)) {
    response.writeHead(304, headers);
    response.end();
    log(304);
    return;
  }

  response.writeHead(200, { ...headers, 'content-length': stats.size });
  log(200);
  if (method === 'HEAD') {
    response.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', () => response.destroy());
  stream.pipe(response);
}

// --- listen, walking up from a busy port -----------------------------------------

const MAX_PORT_TRIES = 10;

function listen(server: Server, port: number, triesLeft: number): void {
  const onError = (err: NodeJS.ErrnoException): void => {
    if (err.code === 'EADDRINUSE' && triesLeft > 0 && port < 65535) {
      console.error(`serve.ts: port ${port} is busy, trying ${port + 1}`);
      listen(server, port + 1, triesLeft - 1);
    } else {
      console.error(`serve.ts: cannot listen on 127.0.0.1:${port} (${err.code ?? err.message})`);
      process.exitCode = 1;
    }
  };
  server.once('error', onError);
  server.listen(port, '127.0.0.1', () => {
    server.removeListener('error', onError);
    const note = port === options.port ? '' : ` (asked for ${options.port})`;
    console.log(`Emberwick: game/ is on http://localhost:${port}${note} — Ctrl+C to stop`);
  });
}

const server = createServer(handle);
listen(server, options.port, MAX_PORT_TRIES);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    // Do not hang on a keep-alive socket a browser is holding open.
    setTimeout(() => process.exit(0), 500).unref();
  });
}
