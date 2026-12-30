import { useEffect, useMemo, useRef, useState } from "react";
import type { BenchCase, BenchView, BoardSnapshot, GameView, LayerView, MatrixRow, SecurityNotice } from "../data/types";
import "./sections.css";

/* ── Seven layers (Figura 1) ─────────────────────────────────────── */
export function Layers({ layers }: { layers: LayerView[] }) {
  const [open, setOpen] = useState(2);
  const harness = layers.find((l) => l.n === 2);
  const others = layers.filter((l) => l.n !== 2);
  const sel = layers.find((l) => l.n === open)!;
  return (
    <div className="layers">
      <div className="panel layers-map">
        <div className="lm-io mono">ENTRADA · work_order.json + INPUT/ sellado</div>
        <div className={`lm-harness ${open === 2 ? "on" : ""}`}>
          <button className="lm-harness-tag" onClick={() => setOpen(2)}>
            <span className="mono">2</span> {harness?.name} — <em>única puerta: ningún agente, skill o herramienta toca disco, red o modelo fuera de harness.run()</em>
          </button>
          <div className="lm-grid">
            {others.map((l) => (
              <button key={l.n} className={`lm-card ${l.n === open ? "on" : ""} ${l.ok ? "ok" : "bad"}`} onClick={() => setOpen(l.n)}>
                <span className="lm-n mono">{l.n}</span>
                <span className="lm-name">{l.name}</span>
                <span className="lm-path mono">{l.path}</span>
                <span className="lm-ra">{l.ra.join(" · ")}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="lm-io mono">SALIDA · OUTPUT/v&lt;N&gt; + TRACE + handoff</div>
      </div>
      <div className="panel panel-pad layer-card">
        <div className="eyebrow">Capa {sel.n} · ficha de defensa</div>
        <h3>{sel.name}</h3>
        <dl>
          <dt>¿Qué hace y qué no hace?</dt><dd>{sel.responsibility}</dd>
          <dt>¿Dónde vive?</dt><dd className="mono">{sel.path}</dd>
          <dt>Requisitos de arquitectura</dt><dd>{sel.ra.map((r) => <span key={r} className="pill muted">{r}</span>)}</dd>
          <dt>Prueba que lo demuestra</dt><dd>{sel.tests.map((t) => <span key={t} className={`pill ${sel.ok ? "ok" : "fail"}`}>{t}</span>)}</dd>
        </dl>
      </div>
    </div>
  );
}

/* ── Bench grid ──────────────────────────────────────────────────── */
export function Bench({ bench, game }: { bench: BenchView; game: GameView }) {
  const [tab, setTab] = useState<"factory" | "product">("product");
  const rows = tab === "factory" ? bench.factory : bench.product;
  const passed = rows.filter((r) => r.runs.every(Boolean)).length;
  const rowsLabel = `${game.id}-TC-01…${bench.product.at(-1)?.id.slice(-2) ?? "16"}`;
  return (
    <div className="panel bench">
      <div className="bench-bar">
        <div className="seg" role="group" aria-label="Banco">
          <button aria-pressed={tab === "product"} onClick={() => setTab("product")}>Producto · {rowsLabel}</button>
          <button aria-pressed={tab === "factory"} onClick={() => setTab("factory")}>Fábrica · TC-F-01…15</button>
        </div>
        <span className="muted tnum">{passed}/{rows.length} casos en verde en las {bench.k} repeticiones</span>
      </div>
      <div className="bench-grid">
        {rows.map((r) => <BenchRow key={r.id} r={r} />)}
      </div>
    </div>
  );
}

function BenchRow({ r }: { r: BenchCase }) {
  const all = r.runs.every(Boolean);
  return (
    <div className={`bench-row ${all ? "ok" : "flaky"}`}>
      <span className="br-id mono">{r.id}</span>
      <span className="br-title">{r.title}</span>
      <span className="br-cov">{r.covers.map((c) => <span key={c} className="mono">{c}</span>)}</span>
      <span className="br-runs" aria-label={`${r.runs.filter(Boolean).length} de ${r.runs.length}`}>
        {r.runs.map((ok, i) => <span key={i} className={ok ? "d ok" : "d bad"} />)}
      </span>
      <span className="br-kind">{r.deterministic ? "determinista" : "depende del tiempo"}</span>
    </div>
  );
}

/* ── Traceability matrix ─────────────────────────────────────────── */
export function Matrix({ rows }: { rows: MatrixRow[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const linked = useMemo(() => {
    if (!hover) return new Set<string>();
    const row = rows.find((r) => r.rf === hover);
    const tests = new Set(row?.tests ?? []);
    return new Set(rows.filter((r) => r.tests.some((t) => tests.has(t))).map((r) => r.rf));
  }, [hover, rows]);
  return (
    <div className="panel matrix-wrap">
      <div className="chain" aria-hidden="true">
        {["Requisito", "Criterio", "Diseño · Tarea", "Prueba", "Evidencia"].map((s, i) => (
          <span key={s} className="chain-step"><span className="mono">{i + 1}</span>{s}</span>
        ))}
      </div>
      <div className="matrix-scroll">
        <table className="matrix">
          <thead>
            <tr><th>RF</th><th>AC</th><th>Componente</th><th>D · T</th><th>Pruebas</th><th>Evidencia</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.rf} onMouseEnter={() => setHover(r.rf)} onMouseLeave={() => setHover(null)} className={hover ? (r.rf === hover ? "hl" : linked.has(r.rf) ? "linked" : "dim") : undefined}>
                <td className="mono">{r.rf}</td>
                <td className="mono">{r.ac}</td>
                <td>{r.component}</td>
                <td className="mono">{r.decision} · {r.tasks.join(", ")}</td>
                <td className="mono"><div className="tests">{r.tests.map((t) => <span key={t}>{t.replace(/^E\d+-/, "")}</span>)}</div></td>
                <td className="mono ev">{r.evidence}</td>
                <td><span className={`pill ${r.verdict === "pass" ? "ok" : r.verdict === "fail" ? "fail" : "muted"}`}>{r.verdict}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Pasa el cursor por una fila: se iluminan los requisitos que comparten prueba. Es el recorrido de la prueba de perturbación (I-3).</p>
    </div>
  );
}

/* ── Security notices ───────────────────────────────────────────── */
const SEC_META: Record<SecurityNotice["kind"], { label: string; cls: string; icon: string }> = {
  quarantine: { label: "Cuarentena", cls: "warn", icon: "☣" },
  policy_deny: { label: "Política · default-deny", cls: "fail", icon: "⊘" },
  escape_attempt: { label: "Escape de ruta", cls: "fail", icon: "⤧" },
  memory_deny: { label: "Memory gate", cls: "fail", icon: "⛁" },
  crosscheck_removed: { label: "Crosscheck informe ↔ traza", cls: "ok", icon: "⇄" },
};

export function Security({ notices }: { notices: SecurityNotice[] }) {
  return (
    <div className="sec-list">
      {notices.map((n, i) => {
        const m = SEC_META[n.kind];
        return (
          <div key={i} className={`panel sec ${m.cls}`}>
            <span className="sec-icon" aria-hidden="true">{m.icon}</span>
            <div>
              <div className="sec-head"><b>{m.label}</b> <span className="mono muted">{n.where}</span> {n.seq > 0 && <span className="mono muted">TRACE#seq={n.seq}</span>}</div>
              <p>{n.message}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ── Replay board ────────────────────────────────────────────────── */
export function Replay({ caseId, snapshots, game }: { caseId: string; snapshots: BoardSnapshot[]; game: GameView }) {
  const [i, setI] = useState(snapshots.length - 1);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (!playing) return;
    timer.current = window.setInterval(() => setI((x) => {
      if (x >= snapshots.length - 1) { setPlaying(false); return x; }
      return x + 1;
    }), 650);
    return () => { if (timer.current) window.clearInterval(timer.current); };
  }, [playing, snapshots.length]);
  if (!snapshots.length) return <div className="panel replay-empty muted">La partida aparece cuando QA la juega contra el producto.</div>;
  const s = snapshots[Math.min(i, snapshots.length - 1)]!;
  const prev = i > 0 ? snapshots[i - 1] : undefined;
  const win = new Set(s.winCells.map(([r, c]) => `${r},${c}`));
  const match = s.oracleHash ? s.hash === s.oracleHash : null;
  const start = () => { if (i >= snapshots.length - 1) setI(0); setPlaying(true); };
  const cols = s.board[0]?.length ?? 7;
  const legal = new Set((s.legalMoves ?? []).map(([r, c]) => `${r},${c}`));
  const tone: Record<string, string> = { [game.colors[0]]: "first", [game.colors[1]]: "second" };
  const look = {
    "--cols": cols,
    "--surface": game.surface ?? "#1b3a8c",
    "--first": game.discs?.[0] ?? "#ff4d6d",
    "--second": game.discs?.[1] ?? "#ffc94d",
  } as React.CSSProperties;

  return (
    <div className="panel replay" style={look}>
      <div className="rp-board-wrap">
        <div className="rp-board" role="grid" aria-label={`Tablero ${caseId}, jugada ${s.seq}`}>
          {s.board.map((row, r) =>
            [...row].map((cell, c) => {
              const was = prev?.board[r]![c];
              const isNew = was === "." && cell !== ".";
              const turned = was !== undefined && was !== "." && was !== cell;
              const motion = turned ? "turned" : !isNew ? "" : game.falls ? "drop" : "placed";
              return (
                <span key={`${r}-${c}`} role="gridcell" className={`rp-cell ${tone[cell] ?? ""} ${win.has(`${r},${c}`) ? "win" : ""} ${legal.has(`${r},${c}`) ? "legal" : ""} ${motion}`} style={isNew && game.falls ? ({ "--row": r } as React.CSSProperties) : undefined} />
              );
            }),
          )}
        </div>
        <div className="rp-cols mono" aria-hidden="true">{Array.from({ length: cols }, (_, c) => <span key={c}>{c}</span>)}</div>
      </div>
      <div className="rp-side">
        <div className="eyebrow">Respuestas del producto · {caseId}</div>
        <div className="rp-state">
          <div><span className="muted">seq</span><b className="tnum">{s.seq}</b></div>
          <div><span className="muted">status</span><b>{s.status}</b></div>
          <div><span className="muted">turno</span><b>{s.turn ?? "—"}</b></div>
          <div><span className="muted">ganador</span><b>{s.winner ?? "—"}</b></div>
          {s.scores && game.colors.map((c) => <div key={c}><span className="muted">fichas {c}</span><b className="tnum">{s.scores![c]}</b></div>)}
        </div>
        <div className={`rp-hash ${match === true ? "ok" : match === false ? "bad" : ""}`}>
          {s.oracleHash ? (
            <>
              <span className="eyebrow">sha256 del estado canónico</span>
              <code>{s.hash}…</code>
              <span>{match ? "✓ idéntico al oráculo" : "✕ difiere del oráculo"}</span>
            </>
          ) : (
            <span className="muted">El hash se compara contra el oráculo en el estado final.</span>
          )}
        </div>
        <input type="range" min={0} max={snapshots.length - 1} value={i} onChange={(e) => { setPlaying(false); setI(Number(e.target.value)); }} aria-label="Jugada" />
        <div className="rp-ctrl">
          <button className="btn ghost" onClick={() => { setPlaying(false); setI(0); }} aria-label="Inicio">⏮</button>
          <button className="btn ghost" onClick={() => { setPlaying(false); setI((x) => Math.max(0, x - 1)); }} aria-label="Anterior">◀</button>
          <button className="btn" onClick={() => (playing ? setPlaying(false) : start())}>{playing ? "Pausa" : "Reproducir"}</button>
          <button className="btn ghost" onClick={() => { setPlaying(false); setI((x) => Math.min(snapshots.length - 1, x + 1)); }} aria-label="Siguiente">▶</button>
          <button className="btn ghost" onClick={() => { setPlaying(false); setI(snapshots.length - 1); }} aria-label="Final">⏭</button>
        </div>
      </div>
    </div>
  );
}
