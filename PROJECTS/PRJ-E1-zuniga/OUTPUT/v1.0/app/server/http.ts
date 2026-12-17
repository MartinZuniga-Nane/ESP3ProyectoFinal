// Superficie HTTP mínima (E1-RF-10, E1-TC-16, D-12): /, /client/…, /healthz; todo lo demás → 404.
// Sin child_process, eval ni new Function. Los .ts del cliente se sirven como JS por type stripping.
import { readFile, realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Raíz única de estáticos: WORK/client/ (este archivo vive en WORK/server/).
export const CLIENT_DIR = path.resolve(fileURLToPath(new URL('../client/', import.meta.url)));
const INDEX_FILE = path.join(CLIENT_DIR, 'index.html');
const CLIENT_PREFIX = '/client/';
export const HEALTH_PATH = '/healthz';

// Solo se sirven extensiones conocidas; los módulos .ts salen como text/javascript.
const CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'],
  ['.ts', 'text/javascript'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

// Cabecera Host aceptable para incluirla en la CSP (evita inyectar caracteres raros).
const HOST_PATTERN = /^[A-Za-z0-9.:[\]-]+$/;

interface Transpiled {
  mtimeMs: number;
  code: string;
}
const transpileCache = new Map<string, Transpiled>();

// Ruta cruda de la petición sin query ni fragmento; Node no la normaliza.
function requestPath(url: string | undefined): string {
  const raw = url ?? '/';
  const cut = raw.search(/[?#]/);
  return cut < 0 ? raw : raw.slice(0, cut);
}

// D-12: resuelve `relative` (lo que sigue a /client/) dentro de `root`. Devuelve null si sale de
// la raíz, si no se puede decodificar, si contiene NUL o si toca un archivo/directorio oculto.
export function resolveClientPath(relative: string, root: string = CLIENT_DIR): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(relative);
  } catch {
    return null;
  }
  if (decoded.length === 0 || decoded.includes('\u0000')) return null;
  const base = path.resolve(root);
  const full = path.resolve(base, decoded);
  if (!full.startsWith(base + path.sep)) return null;
  const parts = path.relative(base, full).split(path.sep);
  if (parts.some((part) => part.startsWith('.'))) return null;
  return full;
}

function securityHeaders(req: IncomingMessage): Record<string, string> {
  const host = req.headers.host;
  const wsSource =
    host !== undefined && HOST_PATTERN.test(host) ? ` ws://${host} wss://${host}` : '';
  return {
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
    'Referrer-Policy': 'no-referrer',
    // E1-RNF-03 / E1-RF-12: solo recursos del propio origen y sin scripts inline.
    'Content-Security-Policy':
      `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; ` +
      `connect-src 'self'${wsSource}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
  };
}

function send(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  type: string,
  body: string | Buffer,
): void {
  res.writeHead(status, {
    ...securityHeaders(req),
    'Content-Type': type,
    'Content-Length': String(Buffer.byteLength(body)),
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

// E1-TC-16: cualquier ruta no listada (incluida /admin) → 404.
function notFound(req: IncomingMessage, res: ServerResponse): void {
  send(req, res, 404, 'text/plain; charset=utf-8', 'Not Found');
}

// D-12: los módulos .ts del cliente pasan por module.stripTypeScriptTypes (cache por mtime).
async function transpile(file: string, mtimeMs: number): Promise<string> {
  const cached = transpileCache.get(file);
  if (cached !== undefined && cached.mtimeMs === mtimeMs) return cached.code;
  const source = await readFile(file, 'utf8');
  const code = stripTypeScriptTypes(source);
  transpileCache.set(file, { mtimeMs, code });
  return code;
}

async function sendFile(req: IncomingMessage, res: ServerResponse, file: string): Promise<void> {
  const ext = path.extname(file).toLowerCase();
  const type = CONTENT_TYPES.get(ext);
  if (type === undefined) return notFound(req, res);
  // Path traversal por enlaces simbólicos: la ruta real también debe quedar dentro de client/.
  const real = await realpath(file).catch(() => null);
  const root = await realpath(CLIENT_DIR).catch(() => null);
  if (real === null || root === null || !real.startsWith(root + path.sep)) return notFound(req, res);
  const info = await stat(real).catch(() => null);
  if (info === null || !info.isFile()) return notFound(req, res);
  const body = ext === '.ts' ? await transpile(real, info.mtimeMs) : await readFile(real);
  send(req, res, 200, type, body);
}

async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(req, res);
  const pathname = requestPath(req.url);
  if (pathname === HEALTH_PATH) return send(req, res, 200, 'text/plain; charset=utf-8', 'ok');
  if (pathname === '/') return sendFile(req, res, INDEX_FILE);
  if (pathname.startsWith(CLIENT_PREFIX)) {
    const file = resolveClientPath(pathname.slice(CLIENT_PREFIX.length));
    if (file !== null) return sendFile(req, res, file);
  }
  notFound(req, res);
}

// Manejador de peticiones para http.createServer.
export function handleHttp(req: IncomingMessage, res: ServerResponse): void {
  serve(req, res).catch((err: unknown) => {
    console.error('Error HTTP:', err);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    send(req, res, 500, 'text/plain; charset=utf-8', 'Internal Server Error');
  });
}
