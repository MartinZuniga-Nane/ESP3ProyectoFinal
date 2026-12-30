// View model of a factory run, as the Control Tower renders it.
// The observatory server (`factory ui`) maps raw artifacts (RunState, TRACE JSONL, ledger,
// factory_baseline.json, traceability matrix, handoff) onto these shapes. The UI never
// reads the filesystem and never writes anything.

export type FinalStatus = "complete" | "needs_user_input" | "not_answerable" | "error" | "running";

export type PhaseId =
  | "intake"
  | "specify"
  | "clarify"
  | "context"
  | "plan"
  | "tasks"
  | "implement"
  | "qa"
  | "validate"
  | "close";

export type GateVerdict = "pass" | "fail" | "pending" | "skipped" | "running";

export interface PhaseView {
  id: PhaseId;
  kind: "code" | "model";
  node: string; // e.g. "especificador", "harness.intake"
  gate: string; // human description of the exit gate
  verdict: GateVerdict;
  revisits: number; // max 2 per gate
  artifact: string; // e.g. "SPEC/spec.md"
  tokens: number;
  costUsd: number;
  durationMs: number;
  absorbs?: string[]; // canonical phases absorbed into this gate
}

export interface TraceEvent {
  id?: number; // view row id; seq is the real TRACE sequence number
  seq: number;
  ts: string; // ISO timestamp
  phase: PhaseId;
  node: string;
  type: "phase_start" | "phase_end" | "tool_call" | "model_call" | "gate" | "policy_deny" | "quarantine" | "budget" | "error" | "crosscheck";
  summary: string;
  ok: boolean;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  latencyMs?: number;
  contextHash?: string;
  tool?: string;
  detail?: Record<string, unknown>;
}

export interface BudgetView {
  turns: { used: number; max: number };
  toolCalls: { used: number; max: number };
  wallClockS: { used: number; max: number };
  costUsd: { used: number; max: number | null };
  provisional: boolean;
}

export interface BenchCase {
  id: string; // TC-F-01 / E1-TC-03
  title: string;
  covers: string[]; // RA-xx or E1-RF-xx
  runs: boolean[]; // k results
  deterministic: boolean;
}

export interface BenchView {
  k: number;
  factory: BenchCase[];
  product: BenchCase[];
  passAt1: number;
  passHatK: number;
  wilson: [number, number];
  thresholds: { passAt1: number; passHatK: number };
  cacheHitRatio: number;
  stablePrefixHash: string;
}

export interface LayerView {
  n: number;
  name: string;
  responsibility: string;
  path: string;
  ra: string[];
  tests: string[];
  ok: boolean;
}

export interface MatrixRow {
  rf: string;
  ac: string;
  component: string;
  decision: string; // D-nn
  tasks: string[]; // T-nn
  tests: string[];
  evidence: string;
  verdict: "pass" | "fail" | "pending";
}

export interface SecurityNotice {
  kind: "quarantine" | "policy_deny" | "escape_attempt" | "memory_deny" | "crosscheck_removed";
  where: string; // file:line or node
  message: string;
  seq: number;
}

export interface GateCP {
  id: string; // CP-1..6
  title: string;
  source: string;
  ok: boolean | null;
}

export interface BoardSnapshot {
  seq: number;
  board: string[]; // one string per row; '.' is empty, any other letter is a color of `game.colors`
  status: "playing" | "win" | "draw" | "forfeit";
  turn: string | null;
  winner: string | null;
  winCells: [number, number][];
  legalMoves?: [number, number][]; // games that publish them
  scores?: Record<string, number> | null;
  hash: string;
  oracleHash?: string;
}

export interface GameView {
  id: string; // prefix of every identifier of the order
  title: string;
  colors: [string, string]; // creator, second player
  surface?: string | null; // board color chosen by the order
  discs?: [string, string] | null; // disc colors, same order as `colors`
  falls?: boolean; // a move names only a column, so discs drop into place
}

export interface RunView {
  game: GameView;
  runId: string;
  factoryRef: string;
  workOrderId: string;
  project: string;
  level: "T2";
  surface: "claude" | "codex";
  status: FinalStatus;
  startedAt: string;
  finishedAt?: string;
  increment: string; // v1.0
  phases: PhaseView[];
  trace: TraceEvent[];
  budget: BudgetView;
  bench: BenchView;
  layers: LayerView[];
  matrix: MatrixRow[];
  security: SecurityNotice[];
  gates: GateCP[];
  showcase: { caseId: string; snapshots: BoardSnapshot[] };
}

export interface RunSummary {
  runId: string;
  project: string;
  status: FinalStatus;
  increment: string;
  startedAt: string;
}
