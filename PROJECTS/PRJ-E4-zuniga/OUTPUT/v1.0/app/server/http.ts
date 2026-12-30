// HTTP layer: static client files, /healthz and a closed route list. (Ex-E4-RF-04, RNF-03, TC-16)
// No child_process, eval or new Function. Anything not declared here answers 404.
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';

// WORK/client, resolved relative to this file.
export const CLIENT_ROOT: string = resolve(fileURLToPath(new URL('../client/', import.meta.url)));

// Closed list of served file types; .ts client modules are served as JavaScript.
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function stripQuery(rawUrl: string): string {
  return rawUrl.split('?')[0].split('#')[0];
}

// Maps a request URL to a file inside `root`, or null when the route is not served
// (unknown route, malformed encoding, or path traversal outside client/).
export function resolveClientPath(rawUrl: string, root: string = CLIENT_ROOT): string | null {
  const pathname = stripQuery(rawUrl);
  if (pathname === '/') return resolve(root, 'index.html');
  const prefix = '/client/';
  if (!pathname.startsWith(prefix)) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(pathname.slice(prefix.length));
  } catch {
    return null;
  }
  if (rel === '') return null;
  if (rel.includes(String.fromCharCode(0)) || rel.includes(String.fromCharCode(92))) return null;
  const target = resolve(root, rel);
  // Path traversal guard: the resolved path must stay strictly inside the client root.
  if (!target.startsWith(root + sep)) return null;
  return target;
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer, method: string): void {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(method === 'HEAD' ? undefined : body);
}

function notFound(res: ServerResponse, method: string): void {
  send(res, 404, 'text/plain; charset=utf-8', 'not found', method);
}

// Request handler for node:http.
export async function handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') return notFound(res, method);
  const rawUrl = req.url ?? '/';
  if (stripQuery(rawUrl) === '/healthz') {
    return send(res, 200, 'text/plain; charset=utf-8', 'ok', method);
  }
  const file = resolveClientPath(rawUrl);
  if (file === null) return notFound(res, method);
  const ext = extname(file).toLowerCase();
  const type = CONTENT_TYPES[ext];
  if (type === undefined) return notFound(res, method);
  let data: Buffer;
  try {
    data = await readFile(file);
  } catch {
    return notFound(res, method);
  }
  if (ext === '.ts') {
    try {
      return send(res, 200, type, stripTypeScriptTypes(data.toString('utf8')), method);
    } catch {
      return send(res, 500, 'text/plain; charset=utf-8', 'transpile error', method);
    }
  }
  return send(res, 200, type, data, method);
}
