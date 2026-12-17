import { useMemo, useState } from "react";
import type { PhaseId, TraceEvent } from "../data/types";
import { PHASE_LABEL, clock, duration, usd } from "../lib/format";
import "./trace.css";

const TYPE_META: Record<TraceEvent["type"], { label: string; cls: string; icon: string }> = {
  phase_start: { label: "inicio", cls: "t-phase", icon: "▸" },
  phase_end: { label: "fin", cls: "t-phase", icon: "◂" },
  tool_call: { label: "herramienta", cls: "t-tool", icon: "⚙" },
  model_call: { label: "modelo", cls: "t-model", icon: "◆" },
  gate: { label: "compuerta", cls: "t-gate", icon: "⛉" },
  policy_deny: { label: "política", cls: "t-deny", icon: "⊘" },
  quarantine: { label: "cuarentena", cls: "t-quar", icon: "☣" },
  budget: { label: "presupuesto", cls: "t-budget", icon: "◔" },
  error: { label: "error", cls: "t-deny", icon: "!" },
  crosscheck: { label: "crosscheck", cls: "t-gate", icon: "⇄" },
};

export function EventRow({ e, compact, onSelect, selected }: { e: TraceEvent; compact?: boolean; onSelect?: (e: TraceEvent) => void; selected?: boolean }) {
  const m = TYPE_META[e.type];
  const Tag = onSelect ? "button" : "div";
  return (
    <Tag className={`ev ${m.cls} ${e.ok ? "" : "is-bad"} ${compact ? "compact" : ""} ${selected ? "is-sel" : ""}`} onClick={onSelect ? () => onSelect(e) : undefined}>
      <span className="ev-seq mono">#{e.seq}</span>
      <span className="ev-icon" aria-hidden="true">{m.icon}</span>
      <span className="ev-type">{m.label}</span>
      <span className="ev-sum">{e.summary}</span>
      {!compact && <span className="ev-phase">{PHASE_LABEL[e.phase]}</span>}
      <span className="ev-time mono">{clock(e.ts)}</span>
    </Tag>
  );
}

const FILTERS: { id: "all" | TraceEvent["type"] | "issues"; label: string }[] = [
  { id: "all", label: "Todo" },
  { id: "model_call", label: "Modelo" },
  { id: "tool_call", label: "Herramientas" },
  { id: "gate", label: "Compuertas" },
  { id: "issues", label: "Incidentes" },
];

export function TraceStream({ trace }: { trace: TraceEvent[] }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [phase, setPhase] = useState<PhaseId | "all">("all");
  const [sel, setSel] = useState<TraceEvent | null>(null);
  const phases = useMemo(() => [...new Set(trace.map((e) => e.phase))], [trace]);

  const rows = useMemo(
    () =>
      trace.filter((e) => {
        if (phase !== "all" && e.phase !== phase) return false;
        if (filter === "all") return true;
        if (filter === "issues") return !e.ok || e.type === "quarantine" || e.type === "policy_deny";
        return e.type === filter;
      }),
    [trace, filter, phase],
  );
  const current = sel ?? rows.find((e) => e.type === "model_call") ?? rows[0] ?? null;

  return (
    <div className="panel trace">
      <div className="trace-bar">
        <div className="seg" role="group" aria-label="Tipo de evento">
          {FILTERS.map((f) => (
            <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Fase">
          <button aria-pressed={phase === "all"} onClick={() => setPhase("all")}>Todas</button>
          {phases.map((p) => (
            <button key={p} aria-pressed={phase === p} onClick={() => setPhase(p)}>{PHASE_LABEL[p]}</button>
          ))}
        </div>
        <span className="muted tnum">{rows.length} / {trace.length} eventos</span>
      </div>
      <div className="trace-body">
        <div className="trace-list" role="list">
          {rows.map((e) => <EventRow key={e.id ?? e.seq} e={e} onSelect={setSel} selected={(current?.id ?? current?.seq) === (e.id ?? e.seq)} />)}
        </div>
        <aside className="inspector" aria-live="polite">
          {current ? (
            <>
              <div className="eyebrow">Evento #{current.seq} · TRACE/run-*.jsonl</div>
              <h4>{current.summary}</h4>
              <div className="insp-grid">
                <Fact k="Fase" v={PHASE_LABEL[current.phase] ?? current.phase} />
                <Fact k="Nodo" v={current.node} mono />
                {current.tool && <Fact k="Herramienta" v={current.tool} mono />}
                {current.contextHash && <Fact k="Context hash" v={current.contextHash} mono />}
                {current.tokensIn != null && <Fact k="Tokens in / out" v={`${current.tokensIn} / ${current.tokensOut ?? 0}`} mono />}
                {current.latencyMs != null && <Fact k="Latencia" v={duration(current.latencyMs)} />}
                {current.costUsd != null && <Fact k="Coste" v={usd(current.costUsd)} />}
                <Fact k="Resultado" v={current.ok ? "ok" : "falla registrada"} />
              </div>
              <pre className="insp-json mono">{JSON.stringify(current, null, 2)}</pre>
            </>
          ) : (
            <p className="muted">Sin eventos para este filtro.</p>
          )}
        </aside>
      </div>
    </div>
  );
}

function Fact({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd className={mono ? "mono" : undefined}>{v}</dd>
    </div>
  );
}
