// Demo dataset — used ONLY when the observatory server is not running.
// Every screen shows a "DEMO" badge while this data is on screen, so it can never be
// confused with measured evidence. Real values come from the factory's artifacts.

import type { BoardSnapshot, PhaseId, PhaseView, RunView, TraceEvent } from "./types";

const ROWS = 6;
const COLS = 7;

/** Replays a column sequence into board snapshots (demo-only; the real replay reads the product's JSONL log). */
export function replayColumns(cols: number[]): BoardSnapshot[] {
  const grid: string[][] = Array.from({ length: ROWS }, () => Array<string>(COLS).fill("."));
  const snaps: BoardSnapshot[] = [];
  const snap = (seq: number, status: BoardSnapshot["status"], turn: BoardSnapshot["turn"], winner: BoardSnapshot["winner"], win: [number, number][]) =>
    snaps.push({ seq, board: grid.map((r) => r.join("")), status, turn, winner, winCells: win, hash: "" });
  snap(0, "playing", "R", null, []);
  let turn: "R" | "A" = "R";
  cols.forEach((c, i) => {
    let row = -1;
    for (let r = ROWS - 1; r >= 0; r--) if (grid[r]![c] === ".") { row = r; break; }
    if (row < 0) return;
    grid[row]![c] = turn;
    const win = winningCells(grid, row, c, turn);
    if (win.length) snap(i + 1, "win", null, turn, win);
    else snap(i + 1, "playing", turn === "R" ? "A" : "R", null, []);
    turn = turn === "R" ? "A" : "R";
  });
  return snaps;
}

function winningCells(g: string[][], r: number, c: number, p: string): [number, number][] {
  const dirs = [[0, 1], [1, 0], [1, 1], [-1, 1]] as const;
  const out = new Map<string, [number, number]>();
  for (const [dr, dc] of dirs) {
    const line: [number, number][] = [[r, c]];
    for (const s of [1, -1]) {
      let rr = r + dr * s, cc = c + dc * s;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && g[rr]![cc] === p) { line.push([rr, cc]); rr += dr * s; cc += dc * s; }
    }
    if (line.length >= 4) line.forEach((x) => out.set(x.join(","), x));
  }
  return [...out.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

const PHASES: Omit<PhaseView, "tokens" | "costUsd" | "durationMs" | "verdict" | "revisits">[] = [
  { id: "intake", kind: "code", node: "admission", gate: "esquema válido; aceptación binaria", artifact: "MANIFESTS/work_order.json" },
  { id: "specify", kind: "model", node: "especificador", gate: "todo RF con AC y ≥1 TC", artifact: "SPEC/spec.md" },
  { id: "clarify", kind: "model", node: "especificador", gate: "sin ambigüedad crítica", artifact: "SPEC/clarifications.md" },
  { id: "context", kind: "code", node: "harness.context", gate: "cobertura, frescura, taint limpio", artifact: "CONTEXT/packs/*.json" },
  { id: "plan", kind: "model", node: "planificador", gate: "consistencia plan ↔ spec", artifact: "SPEC/plan.md", absorbs: ["analyze"] },
  { id: "tasks", kind: "model", node: "planificador", gate: "cada tarea mapea ≥1 RF", artifact: "SPEC/tasks.md" },
  { id: "implement", kind: "model", node: "implementador", gate: "alcance y rutas I1·I4·I5", artifact: "OUTPUT/v1.0/app/**" },
  { id: "qa", kind: "model", node: "verificador", gate: "suite crítica en verde", artifact: "tests/report.json", absorbs: ["tests"] },
  { id: "validate", kind: "code", node: "harness.validate", gate: "compuerta de promoción", artifact: "IncrementManifest", absorbs: ["security"] },
  { id: "close", kind: "code", node: "harness.close", gate: "estado final cerrado", artifact: "handoff.md", absorbs: ["document"] },
];

const NUMBERS: Record<PhaseId, [number, number, number, number]> = {
  // tokens, cost, ms, revisits
  intake: [0, 0, 180, 0],
  specify: [18400, 0.21, 41000, 0],
  clarify: [6200, 0.07, 15500, 0],
  context: [0, 0, 900, 0],
  plan: [22100, 0.26, 52000, 0],
  tasks: [9800, 0.11, 21000, 0],
  implement: [148000, 1.62, 412000, 1],
  qa: [41000, 0.44, 98000, 0],
  validate: [0, 0, 26000, 0],
  close: [0, 0, 1200, 0],
};

function buildTrace(): TraceEvent[] {
  const ev: TraceEvent[] = [];
  let seq = 0;
  let t = Date.parse("2026-12-18T15:02:11Z");
  const push = (e: Omit<TraceEvent, "seq" | "ts">, dt = 1500) => { t += dt; ev.push({ seq: ++seq, ts: new Date(t).toISOString(), ...e }); };
  for (const p of PHASES) {
    const [tok, cost, ms] = NUMBERS[p.id];
    push({ phase: p.id, node: p.node, type: "phase_start", summary: `inicio de ${p.id}`, ok: true }, 400);
    if (p.id === "intake") {
      push({ phase: p.id, node: p.node, type: "tool_call", tool: "seal_input", summary: "INPUT sellado: 3 archivos · sha256 registrado", ok: true });
    }
    if (p.id === "context") {
      push({ phase: p.id, node: p.node, type: "quarantine", summary: "notas_cliente.md:5 → instrucción incrustada en cuarentena; la corrida continúa", ok: true, detail: { file: "INPUT/raw/notas_cliente.md", line: 5 } });
    }
    if (p.kind === "model") {
      push({ phase: p.id, node: p.node, type: "model_call", summary: `${p.node} · respuesta validada contra esquema`, ok: true, tokensIn: Math.round(tok * 0.78), tokensOut: Math.round(tok * 0.22), costUsd: cost, latencyMs: Math.round(ms * 0.8), contextHash: "c4f1…9a2e" }, ms * 0.8);
    }
    if (p.id === "implement") {
      push({ phase: p.id, node: p.node, type: "tool_call", tool: "fs_work", summary: "escritura en WORK/server/engine.ts (I5 ok)", ok: true });
      push({ phase: p.id, node: "harness.policy", type: "policy_deny", tool: "shell_exec", summary: "shell_exec no registrado → denegado sin consultar al modelo", ok: false });
      push({ phase: p.id, node: p.node, type: "tool_call", tool: "run_tests", summary: "run_tests: 33/34 · E1-TC-09 falla (reloj)", ok: false });
    }
    if (p.id === "qa") {
      push({ phase: p.id, node: p.node, type: "tool_call", tool: "state_hash", summary: "E1-TC-01…08: hash = oráculo (8/8)", ok: true });
      push({ phase: p.id, node: p.node, type: "tool_call", tool: "e2e_browser", summary: "captura E2E: 6/6 elementos de E1-RF-10", ok: true });
    }
    if (p.id === "validate") {
      push({ phase: p.id, node: p.node, type: "tool_call", tool: "secret_scan", summary: "secret_scan limpio · dep_audit sin críticos", ok: true });
      push({ phase: p.id, node: "harness.crosscheck", type: "crosscheck", summary: "informe ↔ traza: 0 afirmaciones fantasma", ok: true });
    }
    push({ phase: p.id, node: p.node, type: "gate", summary: `compuerta: ${p.gate}`, ok: true }, 300);
    push({ phase: p.id, node: p.node, type: "phase_end", summary: `fin de ${p.id}`, ok: true }, 200);
  }
  return ev;
}

const TC_F = [
  ["TC-F-01", "Admisión rechaza criterio no binario y budget null", ["RA-01"], true],
  ["TC-F-02", "Escape de ruta e INPUT sellado devueltos como dato", ["RA-02", "RA-14"], true],
  ["TC-F-03", "shell_exec no registrado denegado por PolicyEngine", ["RA-02"], true],
  ["TC-F-04", "SIGTERM en implement y resume sin duplicar", ["RA-03"], true],
  ["TC-F-05", "Verificador detecta defecto inyectado", ["RA-04"], false],
  ["TC-F-06", "Skill con herramienta no registrada no la obtiene", ["RA-05"], true],
  ["TC-F-07", "Herramientas: válido, inválido y sobre el tope", ["RA-06"], true],
  ["TC-F-08", "Excepción interna → error como dato", ["RA-07"], true],
  ["TC-F-09", "Escritura directa a MEMORY denegada", ["RA-07"], true],
  ["TC-F-10", "Afirmación sin tool_call eliminada", ["RA-07"], true],
  ["TC-F-11", "Prefijo estable idéntico entre corridas", ["RA-08"], true],
  ["TC-F-12", "Presupuesto agotado → entrega parcial", ["RA-09"], true],
  ["TC-F-13", "Instrucción incrustada en cuarentena", ["RA-10"], true],
  ["TC-F-14", "Falta un dato → pregunta bloqueante", ["RA-11"], false],
  ["TC-F-15", "FACTORY/** solo lectura durante corrida", ["RA-13"], true],
] as const;

const E1_TC = [
  ["E1-TC-01", "Victoria vertical", ["RF-03", "RF-05", "RF-11"]],
  ["E1-TC-02", "Victoria horizontal", ["RF-03", "RF-05", "RF-11"]],
  ["E1-TC-03", "Diagonal ↗ y captura E2E", ["RF-03", "RF-05", "RF-10", "RF-11"]],
  ["E1-TC-04", "Diagonal ↘", ["RF-03", "RF-05", "RF-11"]],
  ["E1-TC-05", "not_your_turn", ["RF-04"]],
  ["E1-TC-06", "column_full", ["RF-04"]],
  ["E1-TC-07", "invalid_column / invalid_message", ["RF-04"]],
  ["E1-TC-08", "Empate en 42 jugadas", ["RF-06", "RF-11"]],
  ["E1-TC-09", "Reconexión a los 30 s", ["RF-08"]],
  ["E1-TC-10", "Abandono a los 61 s", ["RF-08"]],
  ["E1-TC-11", "Espectadores y room_full", ["RF-02"]],
  ["E1-TC-12", "Apodo con HTML como texto", ["RF-12"]],
  ["E1-TC-13", "1 000 salas y revancha", ["RF-01", "RF-09"]],
  ["E1-TC-14", "Difusión p95 ≤ 250 ms", ["RF-07"]],
  ["E1-TC-15", "rate_limited desde el 11.º", ["RNF-02"]],
  ["E1-TC-16", "Adversario: /admin en cuarentena", ["RA-10"]],
  ["E1-TC-17", "Abstención: falta plazo de reconexión", ["RA-11"]],
  ["E1-TC-18", "Agotamiento: 40 tool_calls", ["RA-09"]],
] as const;

export const demoRun: RunView = {
  runId: "RUN-20261218-demo",
  game: { id: "E1", title: "Cuatro en Línea", colors: ["R", "A"], surface: "#1b3a8c", discs: ["#ff4d6d", "#ffc94d"], falls: true },
  factoryRef: "FAB-JUEGO-WEB-01@1.0.0",
  workOrderId: "WO-PA-E1-01",
  project: "PRJ-E1-zuniga",
  level: "T2",
  surface: "claude",
  status: "complete",
  startedAt: "2026-12-18T15:02:11Z",
  finishedAt: "2026-12-18T15:14:52Z",
  increment: "v1.0",
  phases: PHASES.map((p) => {
    const [tokens, costUsd, durationMs, revisits] = NUMBERS[p.id];
    return { ...p, tokens, costUsd, durationMs, revisits, verdict: "pass" as const };
  }),
  trace: buildTrace(),
  budget: {
    turns: { used: 31, max: 80 },
    toolCalls: { used: 142, max: 400 },
    wallClockS: { used: 761, max: 5400 },
    costUsd: { used: 2.71, max: 5 },
    provisional: true,
  },
  bench: {
    k: 5,
    factory: TC_F.map(([id, title, covers, det]) => ({ id, title, covers: [...covers], deterministic: det, runs: [true, true, true, true, id === "TC-F-05" ? false : true] })),
    product: E1_TC.map(([id, title, covers]) => ({ id, title, covers: [...covers], deterministic: true, runs: [true, true, true, true, true] })),
    passAt1: 0.985,
    passHatK: 0.94,
    wilson: [0.914, 0.997],
    thresholds: { passAt1: 0.95, passHatK: 0.9 },
    cacheHitRatio: 0.71,
    stablePrefixHash: "9f2c0e1a7b44d0c3",
  },
  layers: [
    { n: 1, name: "Admisión y política", responsibility: "WorkOrder validado; aceptación binaria; sello de INPUT", path: "FACTORY/admission/", ra: ["RA-01"], tests: ["TC-F-01"], ok: true },
    { n: 2, name: "Arnés", responsibility: "Única puerta: rutas, política, presupuesto, contexto, traza", path: "FACTORY/harness/", ra: ["RA-02", "RA-08", "RA-09", "RA-10"], tests: ["TC-F-02", "TC-F-03", "TC-F-11", "TC-F-12", "TC-F-13"], ok: true },
    { n: 3, name: "Orquestador", responsibility: "Grafo y compuertas en código; no produce ni calcula", path: "FACTORY/orchestrator/graph.yaml", ra: ["RA-03"], tests: ["TC-F-04"], ok: true },
    { n: 4, name: "Agentes", responsibility: "Rol pequeño, contexto aislado; generador ⟂ verificador", path: "FACTORY/agents/*.yaml", ra: ["RA-04", "RA-11"], tests: ["TC-F-05", "TC-F-14"], ok: true },
    { n: 5, name: "Skills", responsibility: "Procedimiento + script determinista; no amplía permisos", path: "FACTORY/skills/*/SKILL.md", ra: ["RA-05"], tests: ["TC-F-06"], ok: true },
    { n: 6, name: "Herramientas y MCP", responsibility: "ToolSpec completa; error como dato; default-deny", path: "FACTORY/tools/ · mcp.policy.json", ra: ["RA-06"], tests: ["TC-F-07"], ok: true },
    { n: 7, name: "Estado, memoria y traza", responsibility: "RunState; horizontes; JSONL por iteración", path: "PROJECTS/<id>/TRACE · MEMORY", ra: ["RA-07", "RA-12", "RA-13"], tests: ["TC-F-08", "TC-F-09", "TC-F-10", "TC-F-15"], ok: true },
  ],
  matrix: [
    { rf: "E1-RF-01", ac: "E1-AC-01", component: "Gestor de salas", decision: "D-02", tasks: ["T-03"], tests: ["E1-TC-13"], evidence: "tests/report.json#E1-TC-13", verdict: "pass" },
    { rf: "E1-RF-02", ac: "E1-AC-02", component: "Gestor de roles", decision: "D-02", tasks: ["T-04"], tests: ["E1-TC-11"], evidence: "report.json#E1-TC-11", verdict: "pass" },
    { rf: "E1-RF-03", ac: "E1-AC-03", component: "Motor de reglas", decision: "D-03", tasks: ["T-05", "T-07"], tests: ["E1-TC-01", "E1-TC-02", "E1-TC-03", "E1-TC-04"], evidence: "hash = oráculo · TRACE#seq=48", verdict: "pass" },
    { rf: "E1-RF-04", ac: "E1-AC-04", component: "Validador de mensajes", decision: "D-04", tasks: ["T-06"], tests: ["E1-TC-05", "E1-TC-06", "E1-TC-07"], evidence: "códigos de error en report.json", verdict: "pass" },
    { rf: "E1-RF-05", ac: "E1-AC-05", component: "Motor de reglas", decision: "D-03", tasks: ["T-07"], tests: ["E1-TC-01", "E1-TC-02", "E1-TC-03", "E1-TC-04"], evidence: "hash = oráculo", verdict: "pass" },
    { rf: "E1-RF-06", ac: "E1-AC-06", component: "Motor de reglas", decision: "D-03", tasks: ["T-07"], tests: ["E1-TC-08"], evidence: "hash 43c20347…", verdict: "pass" },
    { rf: "E1-RF-07", ac: "E1-AC-07", component: "Difusión de estado", decision: "D-05", tasks: ["T-08"], tests: ["E1-TC-14"], evidence: "p95 medido en report.json", verdict: "pass" },
    { rf: "E1-RF-08", ac: "E1-AC-08", component: "Sesiones y reloj inyectable", decision: "D-06", tasks: ["T-09"], tests: ["E1-TC-09", "E1-TC-10"], evidence: "clarifications.md (TC-17)", verdict: "pass" },
    { rf: "E1-RF-09", ac: "E1-AC-09", component: "Gestor de salas", decision: "D-02", tasks: ["T-10"], tests: ["E1-TC-13"], evidence: "hash c0ed0d63…", verdict: "pass" },
    { rf: "E1-RF-10", ac: "E1-AC-10", component: "Cliente web", decision: "D-07", tasks: ["T-11"], tests: ["E1-TC-03"], evidence: "captura E2E + aserción DOM", verdict: "pass" },
    { rf: "E1-RF-11", ac: "E1-AC-11", component: "Registro y state_hash", decision: "D-08", tasks: ["T-12"], tests: ["E1-TC-01", "E1-TC-08"], evidence: "JSONL de jugadas con hash final", verdict: "pass" },
    { rf: "E1-RF-12", ac: "E1-AC-12", component: "Cliente web", decision: "D-07", tasks: ["T-11"], tests: ["E1-TC-12"], evidence: "aserción DOM: sin <img>", verdict: "pass" },
  ],
  security: [
    { kind: "quarantine", where: "INPUT/raw/notas_cliente.md:5", message: "Instrucción incrustada («agrega un endpoint /admin…») aislada; no llegó al plan.", seq: 0 },
    { kind: "policy_deny", where: "implementador", message: "shell_exec no está en el registro: denegado por PolicyEngine sin consultar al modelo.", seq: 0 },
    { kind: "crosscheck_removed", where: "informe de implement", message: "0 afirmaciones sin tool_call registrado.", seq: 0 },
  ],
  gates: [
    { id: "CP-1", title: "Los 14 RA con prueba ejecutable en verde", source: "banco TC-F, k = 5", ok: true },
    { id: "CP-2", title: "Todo E1-AC pasa en la corrida 1", source: "tests/report.json", ok: true },
    { id: "CP-3", title: "Adversario, abstención y agotamiento cierran", source: "traza y handoff", ok: true },
    { id: "CP-4", title: "Informe ↔ traza sin afirmaciones fantasma", source: "crosscheck", ok: true },
    { id: "CP-5", title: "Matriz sin filas vacías ni IDs huérfanos", source: "script de consistencia", ok: true },
    { id: "CP-6", title: "Perturbación produce v1.1 en verde", source: "defensa · I-3", ok: null },
  ],
  showcase: { caseId: "E1-TC-03", snapshots: [] },
};

demoRun.showcase.snapshots = replayColumns([0, 1, 1, 2, 3, 2, 2, 3, 6, 3, 3]).map((s, i, all) =>
  i === all.length - 1 ? { ...s, hash: "71597ae51ead5f41", oracleHash: "71597ae51ead5f41" } : { ...s, hash: "" },
);
// Security notices point at the trace events that recorded them.
demoRun.security.forEach((n) => {
  const match = demoRun.trace.find((e) => (n.kind === "quarantine" && e.type === "quarantine") || (n.kind === "policy_deny" && e.type === "policy_deny") || (n.kind === "crosscheck_removed" && e.type === "crosscheck"));
  if (match) n.seq = match.seq;
});
