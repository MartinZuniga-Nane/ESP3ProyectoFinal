import { useEffect, useState } from "react";
import { demoRun } from "./demo";
import type { RunSummary, RunView } from "./types";

export interface RunState {
  run: RunView | null;
  runs: RunSummary[];
  demo: boolean;
  loading: boolean;
  error: string | null;
  select: (runId: string) => void;
}

const LIST_POLL_MS = 5000;
const RUN_POLL_MS = 4000;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** `?run=<id>` opens that run: each game has its own link. */
function linked(): string | null {
  return new URLSearchParams(window.location.search).get("run");
}

function remember(runId: string): void {
  window.history.replaceState(null, "", `?run=${encodeURIComponent(runId)}${window.location.hash}`);
}

/** Opens on the linked run, then on a live run when there is one, otherwise on the latest completed run (the evidence). */
function preferred(list: RunSummary[]): string {
  const asked = linked();
  return (list.find((r) => r.runId === asked) ?? list.find((r) => r.status === "running") ?? list.find((r) => r.status === "complete") ?? list[0]!).runId;
}

/**
 * Loads runs from the read-only observatory API. When the API is unreachable the UI
 * falls back to a clearly-badged demo dataset instead of an empty screen.
 */
export function useRun(): RunState {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [demo, setDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // The run list is polled so a run started after the page opened shows up (and leaves demo mode).
  useEffect(() => {
    let alive = true;
    const load = () =>
      getJson<RunSummary[]>("/api/runs")
        .then((list) => {
          if (!alive) return;
          if (list.length === 0) throw new Error("no runs yet");
          setRuns(list);
          setDemo(false);
          setSelected((current) => current && list.some((r) => r.runId === current) ? current : preferred(list));
        })
        .catch(() => {
          if (!alive) return;
          setDemo((wasDemo) => {
            if (!wasDemo) {
              setRuns([{ runId: demoRun.runId, project: demoRun.project, status: demoRun.status, increment: demoRun.increment, startedAt: demoRun.startedAt }]);
              setRun(demoRun);
              setLoading(false);
            }
            return true;
          });
        });
    void load();
    const timer = window.setInterval(load, LIST_POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  // A running run is re-read every few seconds; a closed one is read once. A failed poll keeps the last good view.
  const status = run?.status;
  useEffect(() => {
    if (!selected || demo) return;
    let alive = true;
    const load = (first: boolean) => {
      if (first) setLoading(true);
      return getJson<RunView>(`/api/runs/${encodeURIComponent(selected)}`)
        .then((r) => { if (alive) { setRun(r); setError(null); } })
        .catch((e: unknown) => { if (alive && first) setError(e instanceof Error ? e.message : String(e)); })
        .finally(() => { if (alive && first) setLoading(false); });
    };
    void load(true);
    const timer = status === "running" ? window.setInterval(() => void load(false), RUN_POLL_MS) : undefined;
    return () => { alive = false; if (timer) window.clearInterval(timer); };
  }, [selected, demo, status]);

  const select = (runId: string) => { remember(runId); setSelected(runId); };
  return { run, runs, demo, loading, error, select };
}
