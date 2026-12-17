// Enrutado HTTP sobre la ruta cruda (E1-RNF-03, E1-TC-16): rutas con doble barra, forma
// absoluta o normalizables no pueden alcanzar index.html ni /client/; todo eso → 404.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHttpHandler, requestPath } from "../server/http.ts";

const base = mkdtempSync(join(tmpdir(), "c4-paths-"));
const clientDir = join(base, "client");
writeFileSync(join(base, "secret.txt"), "SECRET-OUTSIDE-CLIENT");

let srv: Server;
let port = 0;

before(async () => {
  const { mkdirSync } = await import("node:fs");
  mkdirSync(clientDir, { recursive: true });
  writeFileSync(join(clientDir, "index.html"), "<!doctype html><title>INDEX-PAGE</title>\n");
  writeFileSync(join(clientDir, "x.ts"), "export const x: number = 1;\n");
  srv = createServer(createHttpHandler(clientDir));
  srv.listen(0, "127.0.0.1");
  await once(srv, "listening");
  port = (srv.address() as AddressInfo).port;
});

after(async () => {
  srv.closeAllConnections();
  await new Promise<void>((done) => srv.close(() => done()));
  rmSync(base, { recursive: true, force: true });
});

interface Res {
  status: number;
  body: string;
}

/** Petición con la ruta tal cual, sin normalización del cliente. */
function get(path: string): Promise<Res> {
  return new Promise((done, fail) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET" }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => done({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", fail);
    req.end();
  });
}

test("requestPath: quita query y rechaza rutas que no empiezan por una única barra", () => {
  assert.equal(requestPath("/"), "/");
  assert.equal(requestPath("/healthz?x=1"), "/healthz");
  assert.equal(requestPath("/client/x.ts#h"), "/client/x.ts");
  assert.equal(requestPath("/admin"), "/admin");
  for (const bad of ["//admin", "//client/x.ts", "//", "///admin", "http://h/admin", "*", "", undefined]) {
    assert.equal(requestPath(bad), null, String(bad));
  }
});

test("E1-TC-16: rutas con doble barra o forma absoluta → 404, nunca index.html", async () => {
  const paths = [
    "//admin",
    "//client/x.ts",
    "//",
    "///admin",
    "//healthz",
    "//127.0.0.1/",
    "//admin?cmd=ls",
    "/admin?x=1",
    "/./healthz",
    "/client/../secret.txt",
    "/client//etc/passwd",
  ];
  for (const p of paths) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    assert.ok(!r.body.includes("INDEX-PAGE"), p);
    assert.ok(!r.body.includes("SECRET"), p);
  }
});

test("Rutas válidas con query siguen funcionando", async () => {
  const h = await get("/healthz?probe=1");
  assert.equal(h.status, 200);
  assert.equal(h.body, "ok");
  const home = await get("/?v=2");
  assert.equal(home.status, 200);
  assert.ok(home.body.includes("INDEX-PAGE"));
  const js = await get("/client/x.ts?v=2");
  assert.equal(js.status, 200);
  assert.ok(!js.body.includes(": number"));
});
