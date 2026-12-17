import { useMemo, useState } from "react";
import type { PhaseId, PhaseView, TraceEvent } from "../data/types";
import { PHASE_LABEL, duration, kTokens, usd } from "../lib/format";
import { EventRow } from "./TraceStream";
import "./pipeline.css";

interface Props {
  phases: PhaseView[];
  trace: TraceEvent[];
}

const VERDICT_GLYPH: Record<PhaseView["verdict"], string> = { pass: "✓", fail: "✕", pending: "·", skipped: "–", running: "◌" };

export function Pipeline({ phases, trace }: Props) {
  const [active, setActive] = useState<PhaseId>(phases.find((p) => p.revisits > 0)?.id ?? phases[0]!.id);
  const totalMs = phases.reduce((a, p) => a + p.durationMs, 0) || 1;
  const phase = phases.find((p) => p.id === active)!;
  const events = useMemo(() => trace.filter((e) => e.phase === active), [trace, active]);

  return (
    <div className="panel pipeline">
      <div className="pipe-legend">
        <span className="pill code"><span className="dot" />código determinista</span>
        <span className="pill model"><span className="dot" />nodo con modelo (4)</span>
        <span className="muted">Las transiciones se evalúan en código · máx. 2 revisitas por compuerta</span>
      </div>

      <ol className="pipe-track" role="list">
        {phases.map((p, i) => (
          <li key={p.id} className={`pipe-step ${p.kind} v-${p.verdict} ${p.id === active ? "is-active" : ""}`}>
            {i > 0 && <span className="pipe-link" aria-hidden="true"><span className="flow" /></span>}
            <button className="pipe-node" onClick={() => setActive(p.id)} aria-pressed={p.id === active} aria-label={`Fase ${PHASE_LABEL[p.id]}, compuerta ${p.verdict}`}>
              <span className="ring">
                <span className="idx mono">{String(i + 1).padStart(2, "0")}</span>
                <span className="verdict">{VERDICT_GLYPH[p.verdict]}</span>
              </span>
              <span className="name">{PHASE_LABEL[p.id]}</span>
              <span className="node mono">{p.node}</span>
              {p.revisits > 0 && <span className="revisit" title="revisitas de la compuerta">↺ {p.revisits}</span>}
            </button>
          </li>
        ))}
      </ol>

      <div className="pipe-time" aria-label="Duración relativa por fase">
        {phases.map((p) => (
          <span key={p.id} className={`seg-${p.kind} ${p.id === active ? "on" : ""}`} style={{ flexGrow: Math.max(p.durationMs / totalMs, 0.012) }} title={`${PHASE_LABEL[p.id]} · ${duration(p.durationMs)}`} />
        ))}
      </div>

      <div className="pipe-detail">
        <div className="pd-card">
          <div className="eyebrow">Fase seleccionada</div>
          <h3>
            {PHASE_LABEL[phase.id]} <span className={`pill ${phase.kind}`}>{phase.kind === "model" ? "modelo" : "código"}</span>
          </h3>
          <dl className="pd-facts">
            <div><dt>Nodo</dt><dd className="mono">{phase.node}</dd></div>
            <div><dt>Compuerta de salida</dt><dd>{phase.gate}</dd></div>
            <div><dt>Artefacto</dt><dd className="mono">{phase.artifact}</dd></div>
            {phase.absorbs && <div><dt>Absorbe</dt><dd className="mono">{phase.absorbs.join(", ")}</dd></div>}
            <div className="row">
              <div><dt>Tokens</dt><dd className="tnum">{kTokens(phase.tokens)}</dd></div>
              <div><dt>Coste</dt><dd className="tnum">{usd(phase.costUsd)}</dd></div>
              <div><dt>Duración</dt><dd className="tnum">{duration(phase.durationMs)}</dd></div>
              <div><dt>Revisitas</dt><dd className="tnum">{phase.revisits} / 2</dd></div>
            </div>
          </dl>
        </div>
        <div className="pd-events">
          <div className="eyebrow">Eventos de traza · {events.length}</div>
          <div className="pd-list">
            {events.map((e) => <EventRow key={e.id ?? e.seq} e={e} compact />)}
          </div>
        </div>
      </div>
    </div>
  );
}
