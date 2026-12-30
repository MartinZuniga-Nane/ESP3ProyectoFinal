import type React from "react";
import type { BenchView, BudgetView, GateCP, PhaseView, RunView } from "../data/types";
import { PHASE_LABEL, STATUS_LABEL, duration, kTokens, pct, usd } from "../lib/format";
import "./overview.css";

// The headline states only what the evidence supports for the current status.
function headline(status: RunView["status"], title: string): React.ReactNode {
  const game = <span className="grad">{title}</span>;
  switch (status) {
    case "complete": return <>La fábrica construyó {game} y lo demostró con evidencia.</>;
    case "running": return <>La fábrica está construyendo {game}, fase por fase.</>;
    case "needs_user_input": return <>La fábrica se detuvo: {game} necesita una respuesta humana.</>;
    case "not_answerable": return <>La fábrica se abstuvo: falta evidencia para {game}.</>;
    case "error": return <>Entrega parcial de {game}: incompleta y reanudable.</>;
  }
}

export function Hero({ run }: { run: RunView }) {
  const ms = run.finishedAt ? Date.parse(run.finishedAt) - Date.parse(run.startedAt) : 0;
  const passed = run.gates.filter((g) => g.ok === true).length;
  const statusCls = run.status === "complete" ? "ok" : run.status === "error" ? "fail" : "warn";
  return (
    <div className="hero panel">
      <div className="hero-main">
        <div className="eyebrow">Corrida {run.increment} · {run.workOrderId}</div>
        <h1>{headline(run.status, run.game.title)}</h1>
        <p className="hero-sub">
          Orden de trabajo → 10 fases con compuerta en código → producto en <code>OUTPUT/{run.increment}/</code>, verificado
          contra el oráculo por hash. Cada afirmación remite a un evento de traza.
        </p>
        <div className="hero-chips">
          <span className={`pill ${statusCls}`}><span className="dot" />estado: {STATUS_LABEL[run.status]}</span>
          <span className="pill muted">nivel {run.level}</span>
          <span className="pill muted">superficie: {run.surface === "claude" ? "Claude Code" : "Codex"}</span>
          {ms > 0 && <span className="pill muted">duración {duration(ms)}</span>}
          <span className="pill muted mono">{run.runId}</span>
        </div>
        <FlowStrip run={run} />
      </div>
      <div className="hero-gates">
        <div className="hg-head">
          <span className="eyebrow">Compuertas del proyecto</span>
          <span className="hg-count tnum">{passed}<small>/{run.gates.length}</small></span>
        </div>
        <ul>
          {run.gates.map((g) => <GateRow key={g.id} g={g} />)}
        </ul>
        <p className="muted hg-note">Binarias y no compensables: un «no» bloquea la promoción.</p>
      </div>
    </div>
  );
}

function GateRow({ g }: { g: GateCP }) {
  const cls = g.ok === true ? "ok" : g.ok === false ? "fail" : "pending";
  return (
    <li className={`gate ${cls}`}>
      <span className="g-mark" aria-hidden="true">{g.ok === true ? "✓" : g.ok === false ? "✕" : "…"}</span>
      <span className="g-id mono">{g.id}</span>
      <span className="g-title">{g.title}</span>
      <span className="g-src">{g.source}</span>
    </li>
  );
}

export function Kpis({ bench, budget }: { bench: BenchView; budget: BudgetView }) {
  return (
    <div className="grid-4">
      <Kpi label="pass@1" value={pct(bench.passAt1)} hint={`umbral ${pct(bench.thresholds.passAt1, 0)}`} ok={bench.passAt1 >= bench.thresholds.passAt1}>
        <Spark value={bench.passAt1} threshold={bench.thresholds.passAt1} />
      </Kpi>
      <Kpi label={`pass^${bench.k}`} value={pct(bench.passHatK)} hint={`Wilson 95%: ${pct(bench.wilson[0])} – ${pct(bench.wilson[1])}`} ok={bench.passHatK >= bench.thresholds.passHatK}>
        <WilsonBar lo={bench.wilson[0]} hi={bench.wilson[1]} point={bench.passHatK} threshold={bench.thresholds.passHatK} />
      </Kpi>
      <Kpi label="Coste / presupuesto" value={usd(budget.costUsd.used)} hint={budget.costUsd.max ? `de ${usd(budget.costUsd.max)}${budget.provisional ? " · provisional" : ""}` : "sin tope publicado"} ok={!budget.costUsd.max || budget.costUsd.used <= budget.costUsd.max}>
        <Ring value={budget.costUsd.max ? budget.costUsd.used / budget.costUsd.max : 0} />
      </Kpi>
      <Kpi label="Acierto de caché" value={pct(bench.cacheHitRatio, 0)} hint={<>prefijo estable <code title={bench.stablePrefixHash}>{bench.stablePrefixHash.slice(0, 12)}…</code></>} ok>
        <Ring value={bench.cacheHitRatio} tone="model" />
      </Kpi>
    </div>
  );
}

function Kpi({ label, value, hint, ok, children }: { label: string; value: string; hint: React.ReactNode; ok: boolean; children: React.ReactNode }) {
  return (
    <div className={`panel kpi ${ok ? "" : "kpi-bad"}`}>
      <div className="kpi-text">
        <span className="eyebrow">{label}</span>
        <span className="kpi-value tnum">{value}</span>
        <span className="kpi-hint">{hint}</span>
      </div>
      <div className="kpi-viz">{children}</div>
    </div>
  );
}

function Ring({ value, tone = "ok" }: { value: number; tone?: "ok" | "model" }) {
  const r = 26, c = 2 * Math.PI * r, v = Math.min(Math.max(value, 0), 1);
  return (
    <svg viewBox="0 0 64 64" width="64" height="64" className={`ring-viz ${tone}`} aria-hidden="true">
      <circle cx="32" cy="32" r={r} className="track" />
      <circle cx="32" cy="32" r={r} className="val" strokeDasharray={`${c * v} ${c}`} transform="rotate(-90 32 32)" />
      <text x="32" y="36" textAnchor="middle" className="ring-label">{Math.round(v * 100)}</text>
    </svg>
  );
}

function Spark({ value, threshold }: { value: number; threshold: number }) {
  return (
    <div className="meter" aria-hidden="true">
      <span className="fill" style={{ width: `${value * 100}%` }} />
      <span className="thr" style={{ left: `${threshold * 100}%` }} />
    </div>
  );
}

function WilsonBar({ lo, hi, point, threshold }: { lo: number; hi: number; point: number; threshold: number }) {
  return (
    <div className="meter wilson" aria-hidden="true">
      <span className="band" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%` }} />
      <span className="pt" style={{ left: `${point * 100}%` }} />
      <span className="thr" style={{ left: `${threshold * 100}%` }} />
    </div>
  );
}

export function BudgetPanel({ budget }: { budget: BudgetView }) {
  const rows = [
    { k: "Turnos", used: budget.turns.used, max: budget.turns.max, fmt: (n: number) => `${n}` },
    { k: "Tool calls", used: budget.toolCalls.used, max: budget.toolCalls.max, fmt: (n: number) => `${n}` },
    { k: "Reloj", used: budget.wallClockS.used, max: budget.wallClockS.max, fmt: (n: number) => duration(n * 1000) },
    { k: "Coste USD", used: budget.costUsd.used, max: budget.costUsd.max ?? 0, fmt: usd },
  ];
  return (
    <div className="panel panel-pad budget">
      <div className="panel-title">
        <span className="eyebrow">Presupuesto · comprobado antes de gastar</span>
        {budget.provisional && <span className="pill warn">budget.json provisional</span>}
      </div>
      {rows.map((r) => {
        const ratio = r.max ? r.used / r.max : 0;
        return (
          <div key={r.k} className="b-row">
            <span className="b-k">{r.k}</span>
            <div className="b-bar"><span style={{ width: `${Math.min(ratio, 1) * 100}%` }} className={ratio > 0.85 ? "hot" : ""} /></div>
            <span className="b-v tnum">{r.fmt(r.used)} <span className="muted">/ {r.max ? r.fmt(r.max) : "—"}</span></span>
          </div>
        );
      })}
      <p className="muted small">Al agotarse: entrega parcial marcada incompleta y reanudable, nunca un error mudo (TC-F-12).</p>
    </div>
  );
}

export function TokensPanel({ phases }: { phases: PhaseView[] }) {
  const max = Math.max(...phases.map((p) => p.tokens), 1);
  const total = phases.reduce((a, p) => a + p.tokens, 0);
  const cost = phases.reduce((a, p) => a + p.costUsd, 0);
  return (
    <div className="panel panel-pad tokens">
      <div className="panel-title">
        <span className="eyebrow">Tokens y coste por fase · ledger</span>
        <span className="muted tnum">{kTokens(total)} tok · {usd(cost)}</span>
      </div>
      <div className="tk-list">
        {phases.map((p) => (
          <div key={p.id} className="tk-row">
            <span className="tk-name">{PHASE_LABEL[p.id]}</span>
            <div className="tk-bar">
              <span className={p.kind} style={{ width: `${(p.tokens / max) * 100}%` }} />
            </div>
            <span className="tk-v tnum">{p.tokens ? kTokens(p.tokens) : <span className="muted">código</span>}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const flow = (run: RunView) => [
  { k: "Orden", d: run.workOrderId, cls: "io" },
  { k: "Fábrica", d: "10 fases · 7 capas", cls: "fab" },
  { k: "Producto", d: `OUTPUT/${run.increment}/app`, cls: "prod" },
  { k: "Banco", d: `${run.game.id}-TC · TC-F · k=5`, cls: "bench" },
  { k: "Compuerta", d: "promoción booleana", cls: "gate" },
];

/** Order → factory → product → bench → gate: what is evaluated is the factory, not just the game. */
function FlowStrip({ run }: { run: RunView }) {
  return (
    <ol className="flow-strip" aria-label="Flujo de evaluación">
      {flow(run).map((f, i) => (
        <li key={f.k} className={f.cls} style={{ animationDelay: `${i * 0.35}s` }}>
          <b>{f.k}</b>
          <span className="mono">{f.d}</span>
        </li>
      ))}
    </ol>
  );
}
