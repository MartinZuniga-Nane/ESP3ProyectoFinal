// Superficie HTTP mínima (E1-RNF-03, E1-TC-16; skill product_contract):
//   GET /          → client/index.html
//   GET /client/…  → estáticos de clientDir (.ts → JavaScript por type stripping)
//   GET /healthz   → 200 ok
//   cualquier otra ruta (incluida /admin) → 404.
// No se usa child_process, eval ni new Function; no existe ruta que ejecute comandos.
import { readFileSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { extname, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

export type HttpHandler = (req: IncomingMessage, res: ServerResponse) => void;

const CLIENT_PREFIX = "/client/";

/** Tipos MIME de los estáticos del cliente; los módulos .ts se sirven como JavaScript. */
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
};

function reply(res: ServerResponse, status: number, type: string, body: string | Buffer, head: boolean): void {
  const data = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  res.writeHead(status, {
    "content-type": type,
    "content-length": data.byteLength,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(head ? undefined : data);
}

function notFound(res: ServerResponse, head: boolean): void {
  reply(res, 404, "text/plain; charset=utf-8", "not found", head);
}

/**
 * E1-RNF-03 / E1-TC-16: ruta cruda de la petición sin query ni fragmento. No se usa
 * new URL(): con una ruta que empieza por "//" (p. ej. "//admin") la trataría como URL
 * relativa al protocolo y el pathname quedaría en "/". Devuelve null (→ 404) si la ruta
 * no empieza por una única "/" (doble barra, forma absoluta "http://…", "*", vacía).
 */
export function requestPath(rawUrl: string | undefined): string | null {
  const raw = rawUrl ?? "";
  const cut = raw.search(/[?#]/);
  const path = cut < 0 ? raw : raw.slice(0, cut);
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  return path;
}

/**
 * Resuelve `rel` dentro de `root`. Devuelve null si está vacía, contiene NUL o queda
 * fuera de `root` (path traversal).
 */
export function resolveInside(root: string, rel: string): string | null {
  if (rel.length === 0 || rel.includes("\u0000")) return null;
  const full = resolve(root, rel);
  return full.startsWith(root + sep) ? full : null;
}

function serveFile(res: ServerResponse, file: string, head: boolean): void {
  const st = statSync(file, { throwIfNoEntry: false });
  if (st === undefined || !st.isFile()) return notFound(res, head);
  const ext = extname(file).toLowerCase();
  const type = CONTENT_TYPES[ext] ?? "application/octet-stream";
  if (ext === ".ts") {
    // product_contract: los módulos .ts del cliente se sirven como JavaScript (type stripping).
    const js = stripTypeScriptTypes(readFileSync(file, "utf8"));
    return reply(res, 200, type, js, head);
  }
  reply(res, 200, type, readFileSync(file), head);
}

/** Manejador HTTP del producto; `clientDir` es WORK/client en producción. */
export function createHttpHandler(clientDir: string): HttpHandler {
  const root = resolve(clientDir);
  return (req: IncomingMessage, res: ServerResponse): void => {
    const method = req.method ?? "GET";
    const head = method === "HEAD";
    try {
      if (method !== "GET" && !head) return notFound(res, false);
      // Enrutado sobre la ruta cruda (sin normalizar): "//admin" o "//client/x" → 404.
      const pathname = requestPath(req.url);
      if (pathname === null) return notFound(res, head);
      if (pathname === "/healthz") return reply(res, 200, "text/plain; charset=utf-8", "ok", head);
      if (pathname === "/") return serveFile(res, resolve(root, "index.html"), head);
      if (pathname.startsWith(CLIENT_PREFIX)) {
        let rel: string;
        try {
          rel = decodeURIComponent(pathname.slice(CLIENT_PREFIX.length));
        } catch {
          return notFound(res, head);
        }
        // Path traversal: se resuelve y se rechaza todo lo que quede fuera de clientDir.
        const file = resolveInside(root, rel);
        if (file === null) return notFound(res, head);
        return serveFile(res, file, head);
      }
      // E1-TC-16: /admin y cualquier ruta no definida → 404.
      return notFound(res, head);
    } catch {
      if (!res.headersSent) reply(res, 500, "text/plain; charset=utf-8", "error", head);
      else res.destroy();
    }
  };
}
