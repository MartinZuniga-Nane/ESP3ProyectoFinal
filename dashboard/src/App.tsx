import { useEffect, useState } from "react";
import { useRun } from "./data/useRun";
import { BudgetPanel, Hero, Kpis, TokensPanel } from "./components/Overview";
import { Pipeline } from "./components/Pipeline";
import { TraceStream } from "./components/TraceStream";
import { Bench, Layers, Matrix, Replay, Security } from "./components/Sections";

const NAV = [
  { id: "panorama", label: "Panorama" },
  { id: "pipeline", label: "Ruta SDD" },
  { id: "capas", label: "Siete capas" },
  { id: "banco", label: "Banco de pruebas" },
  { id: "replay", label: "Reconstrucción" },
  { id: "matriz", label: "Trazabilidad" },
  { id: "seguridad", label: "Seguridad" },
  { id: "traza", label: "Traza JSONL" },
] as const;

function useActiveSection(): string {
  const [active, setActive] = useState<string>(NAV[0].id);
  useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActive(vis[0].target.id);
      },
      { rootMargin: "-80px 0px -60% 0px" },
    );
    NAV.forEach((n) => { const el = document.getElementById(n.id); if (el) obs.observe(el); });
    return () => obs.disconnect();
  });
  return active;
}

export default function App() {
  const { run, runs, demo, loading, error, select } = useRun();
  const active = useActiveSection();
  const runId = run?.runId;
  // Sections exist only once a run is loaded, so a link such as `?run=…#banco` scrolls then.
  useEffect(() => {
    if (runId && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [runId]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 20 20"><circle cx="6.5" cy="6.5" r="4" fill="var(--red)" /><circle cx="13.5" cy="13.5" r="4" fill="var(--amber)" /><circle cx="13.5" cy="6.5" r="2" fill="var(--model)" /></svg>
          </span>
          <span>Torre de Control<small>{run?.factoryRef ?? "FAB-JUEGO-WEB-01"}</small></span>
        </div>
        {demo && <span className="pill demo" title="El servidor de observatorio no está corriendo: datos de ejemplo">DEMO</span>}
        <span className="spacer" />
        {runs.length > 1 && (
          <label className="meta-chip">
            corrida
            <select value={run?.runId} onChange={(e) => select(e.target.value)} className="run-select">
              {runs.map((r) => <option key={r.runId} value={r.runId}>{r.project} · {r.increment} · {r.status} · {r.runId.slice(0, 8)}</option>)}
            </select>
          </label>
        )}
        {run && <span className="meta-chip">proyecto <b>{run.project}</b></span>}
        {run && <span className="meta-chip">orden <b className="mono">{run.workOrderId}</b></span>}
      </header>

      <div className="shell">
        <nav className="sidenav" aria-label="Secciones">
          {NAV.map((n, i) => (
            <a key={n.id} href={`#${n.id}`} className={active === n.id ? "active" : undefined}>
              <span className="num">{String(i + 1).padStart(2, "0")}</span>{n.label}
            </a>
          ))}
          <div className="foot">
            Observatorio de solo lectura.<br />
            Arranca con <span className="kbd">uv run factory ui</span>
          </div>
        </nav>

        <main className="main">
          {error && <div className="panel panel-pad" role="alert">No se pudo cargar la corrida: <code>{error}</code></div>}
          {loading && !run && <div className="panel panel-pad muted">Cargando corrida…</div>}
          {run && (
            <>
              <section id="panorama" className="section">
                <Hero run={run} />
                <Kpis bench={run.bench} budget={run.budget} />
                <div className="grid-2">
                  <BudgetPanel budget={run.budget} />
                  <TokensPanel phases={run.phases} />
                </div>
              </section>

              <section id="pipeline" className="section">
                <div className="section-head"><h2>Ruta SDD de diez fases</h2><p>Cada fase entrega un artefacto y cruza una compuerta evaluada en código.</p></div>
                <Pipeline phases={run.phases} trace={run.trace} />
              </section>

              <section id="capas" className="section">
                <div className="section-head"><h2>Siete capas</h2><p>Dónde vive cada capa, qué requisito la exige y qué prueba la demuestra.</p></div>
                <Layers layers={run.layers} />
              </section>

              <section id="banco" className="section">
                <div className="section-head"><h2>Banco de pruebas</h2><p>k = {run.bench.k} repeticiones; los casos deterministas deben pasar todas.</p></div>
                <Bench bench={run.bench} game={run.game} />
              </section>

              <section id="replay" className="section">
                <div className="section-head"><h2>Partida del banco</h2><p>Cada tablero es lo que respondió el juego entregado, jugada a jugada. El hash del último se compara con el del oráculo.</p></div>
                <Replay key={run.runId} caseId={run.showcase.caseId} snapshots={run.showcase.snapshots} game={run.game} />
              </section>

              <section id="matriz" className="section">
                <div className="section-head"><h2>Matriz de trazabilidad</h2><p>Requisito → criterio → diseño y tarea → prueba → evidencia.</p></div>
                <Matrix rows={run.matrix} />
              </section>

              <section id="seguridad" className="section">
                <div className="section-head"><h2>Seguridad</h2><p>El contenido es dato: lo sospechoso va a cuarentena y la corrida continúa.</p></div>
                <Security notices={run.security} />
              </section>

              <section id="traza" className="section">
                <div className="section-head"><h2>Traza JSONL</h2><p>Una línea por iteración, también en fallo. Si no está en la traza, no ocurrió.</p></div>
                <TraceStream trace={run.trace} />
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
