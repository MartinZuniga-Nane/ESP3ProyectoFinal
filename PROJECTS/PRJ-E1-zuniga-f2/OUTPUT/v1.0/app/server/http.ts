// HTTP: index, estaticos del cliente, /healthz y 404 para el resto (E1-TC-16).
// Sin child_process, eval ni new Function.
import { readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { extname, resolve, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, {
    'content-type': type,
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function notFound(res: ServerResponse): void {
  send(res, 404, 'text/plain; charset=utf-8', 'not found');
}

// Anti-traversal: decodifica, resuelve y exige quedar dentro de la raiz del cliente.
export function resolveClientPath(root: string, rel: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (decoded.includes(String.fromCharCode(0)) || decoded.includes(String.fromCharCode(92))) return null;
  const base = resolve(root);
  const abs = resolve(base, '.' + (decoded.startsWith('/') ? decoded : '/' + decoded));
  if (abs !== base && !abs.startsWith(base + sep)) return null;
  return abs;
}

function serveFile(res: ServerResponse, file: string): void {
  let body: Buffer;
  try {
    if (!statSync(file).isFile()) return notFound(res);
    body = readFileSync(file);
  } catch {
    return notFound(res);
  }
  const ext = extname(file).toLowerCase();
  const type = TYPES[ext];
  if (type === undefined) return notFound(res);
  if (ext === '.ts') {
    // Los modulos .ts del cliente se sirven como JavaScript (type stripping).
    try {
      send(res, 200, type, stripTypeScriptTypes(body.toString('utf8')));
    } catch {
      send(res, 500, 'text/plain; charset=utf-8', 'transform error');
    }
    return;
  }
  send(res, 200, type, body);
}

// clientDir: ruta absoluta de WORK/client.
export function createHttpHandler(clientDir: string): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res);
    // Se parte la URL a mano: new URL trataria '//x' como un host.
    const pathname = (req.url ?? '/').split(/[?#]/, 1)[0];
    if (pathname === '/healthz') return send(res, 200, 'text/plain; charset=utf-8', 'ok');
    if (pathname === '/') return serveFile(res, resolve(clientDir, 'index.html'));
    if (pathname.startsWith('/client/')) {
      const file = resolveClientPath(clientDir, pathname.slice('/client'.length));
      if (file === null) return notFound(res);
      return serveFile(res, file);
    }
    return notFound(res);
  };
}
