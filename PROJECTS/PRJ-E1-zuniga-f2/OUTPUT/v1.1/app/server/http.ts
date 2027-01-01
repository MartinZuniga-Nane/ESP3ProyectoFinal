// HTTP mínimo: index, estáticos de client/, /healthz y 404 para todo lo demás (E1-RNF-03, E1-TC-16).
// Sin child_process, eval ni new Function. La ruta se resuelve y debe quedar dentro de WORK/client/.
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { extname, resolve, sep } from 'node:path';

// WORK/client/ (este archivo está en WORK/server/).
export const CLIENT_DIR = resolve(import.meta.dirname, '..', 'client');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res: ServerResponse, status: number, type: string, body: string | Buffer, head: boolean): void {
  res.writeHead(status, {
    'content-type': type,
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
  });
  res.end(head ? undefined : body);
}

function notFound(res: ServerResponse, head: boolean): void {
  send(res, 404, 'text/plain; charset=utf-8', 'not found', head);
}

// Sirve un archivo de client/; cualquier fallo o salida del directorio => 404.
async function serveClientFile(rel: string, res: ServerResponse, head: boolean): Promise<void> {
  const full = resolve(CLIENT_DIR, rel);
  if (!full.startsWith(CLIENT_DIR + sep)) return notFound(res, head);
  const ext = extname(full).toLowerCase();
  const type = TYPES[ext];
  if (!type) return notFound(res, head);
  let data: Buffer;
  try {
    data = await readFile(full);
  } catch {
    return notFound(res, head);
  }
  if (ext === '.ts') {
    try {
      const js = stripTypeScriptTypes(data.toString('utf8'));
      return send(res, 200, type, js, head);
    } catch {
      return send(res, 500, 'text/plain; charset=utf-8', 'error', head);
    }
  }
  send(res, 200, type, data, head);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const head = req.method === 'HEAD';
  if (req.method !== 'GET' && !head) return notFound(res, false);
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    return notFound(res, head);
  }
  if (path.includes('\0')) return notFound(res, head);
  if (path === '/healthz') return send(res, 200, 'text/plain; charset=utf-8', 'ok', head);
  if (path === '/') return serveClientFile('index.html', res, head);
  if (path.startsWith('/client/')) return serveClientFile(path.slice('/client/'.length), res, head);
  return notFound(res, head);
}

export function createHttpServer(): Server {
  return createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, 'text/plain; charset=utf-8', 'error', false);
      else res.end();
    });
  });
}
