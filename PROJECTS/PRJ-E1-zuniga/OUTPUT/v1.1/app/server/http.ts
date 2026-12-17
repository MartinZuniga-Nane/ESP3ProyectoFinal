import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { extname, join, resolve, sep } from 'node:path';

// E1-RF-10: default location of the client files (WORK/client).
export const DEFAULT_CLIENT_DIR = resolve(import.meta.dirname, '..', 'client');

const TEXT = 'text/plain; charset=utf-8';

// E1-RNF-03: closed list of served file types; anything else is a 404. No remote assets are ever referenced.
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript',
  '.ts': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

// E1-TC-16: map a URL path to a file inside clientDir, or null when it is not a static route
// or tries to leave clientDir (path traversal).
export function resolveStaticPath(clientDir: string, pathname: string): string | null {
  const root = resolve(clientDir);
  if (pathname === '/') return join(root, 'index.html');
  const prefix = '/client/';
  if (!pathname.startsWith(prefix)) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(pathname.slice(prefix.length));
  } catch {
    return null;
  }
  if (rel === '' || rel.includes('\0') || rel.includes('\\')) return null;
  // No dot-segments and no hidden files.
  if (rel.split('/').some((segment) => segment.startsWith('.'))) return null;
  const full = resolve(root, rel);
  if (!full.startsWith(root + sep)) return null;
  return full;
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer, head: boolean): void {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (head) res.end();
  else res.end(body);
}

async function handle(req: IncomingMessage, res: ServerResponse, clientDir: string): Promise<void> {
  const head = req.method === 'HEAD';
  if (req.method !== 'GET' && !head) {
    send(res, 404, TEXT, 'not found', false);
    return;
  }
  let pathname: string;
  try {
    pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  } catch {
    send(res, 404, TEXT, 'not found', head);
    return;
  }

  if (pathname === '/healthz') {
    send(res, 200, TEXT, 'ok', head);
    return;
  }

  const file = resolveStaticPath(clientDir, pathname);
  const type = file === null ? undefined : CONTENT_TYPES[extname(file).toLowerCase()];
  if (file === null || type === undefined) {
    send(res, 404, TEXT, 'not found', head);
    return;
  }
  let data: Buffer;
  try {
    data = await readFile(file);
  } catch {
    send(res, 404, TEXT, 'not found', head);
    return;
  }
  if (extname(file).toLowerCase() === '.ts') {
    // Client .ts modules are served as JavaScript through type stripping.
    let code: string;
    try {
      code = stripTypeScriptTypes(data.toString('utf8'));
    } catch {
      send(res, 500, TEXT, 'transform error', head);
      return;
    }
    send(res, 200, type, code, head);
    return;
  }
  send(res, 200, type, data, head);
}

// E1-RF-10: the only HTTP routes are /, /client/..., /healthz; everything else is 404 (E1-TC-16).
export function createHttpHandler(clientDir: string = DEFAULT_CLIENT_DIR) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    handle(req, res, clientDir).catch(() => {
      if (!res.headersSent) send(res, 500, TEXT, 'error', false);
      else res.end();
    });
  };
}
