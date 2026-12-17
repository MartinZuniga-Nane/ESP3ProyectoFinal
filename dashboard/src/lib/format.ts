export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
export const usd = (x: number) => `$${x.toFixed(2)}`;
export const kTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : `${n}`);

export function duration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  const m = Math.floor(s / 60);
  const rest = Math.round(s % 60);
  return rest ? `${m} min ${rest} s` : `${m} min`;
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });

export const PHASE_LABEL: Record<string, string> = {
  intake: "Intake",
  specify: "Specify",
  clarify: "Clarify",
  context: "Context",
  plan: "Plan",
  tasks: "Tasks",
  implement: "Implement",
  qa: "QA",
  validate: "Validate",
  close: "Close",
};

export const STATUS_LABEL: Record<string, string> = {
  complete: "complete",
  needs_user_input: "needs_user_input",
  not_answerable: "not_answerable",
  error: "error",
  running: "en curso",
};
