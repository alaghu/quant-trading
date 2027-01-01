import fs from "node:fs";
import path from "node:path";
import type { LineageSetNode, LineageStatus } from "@/components/CdxLineageSwimlane";

const TRACKER_PATH = path.resolve(process.cwd(), "../data/discovery_set_tracker.json");
const RUNS_PATH = path.resolve(process.cwd(), "../data/cdx_no_db_runs.jsonl");

const VALID_STATUSES = new Set<LineageStatus>([
  "PROCEED_OR_STRUCTURE",
  "CONTROL_ANCHOR",
  "AUDIT_ONLY",
  "REJECTED",
  "ERROR_ENV",
  "PENDING_RECEIPT",
]);

function normalizeStatus(raw: unknown): LineageStatus {
  const s = String(raw ?? "PENDING_RECEIPT");
  return VALID_STATUSES.has(s as LineageStatus) ? (s as LineageStatus) : "PENDING_RECEIPT";
}

function defaultNextStep(status: LineageStatus, pod: string): string {
  switch (status) {
    case "PROCEED_OR_STRUCTURE":
      return `Advance ${pod} to SCREEN (m=P) under < 2026-01-01`;
    case "CONTROL_ANCHOR":
      return "Keep as baseline anchor; do not promote directly";
    case "AUDIT_ONLY":
      return "Hold for manual receipt & acceptance-timestamp audit";
    case "REJECTED":
      return "Locked in rejected_registry.json; single-axis pivot only";
    case "ERROR_ENV":
      return `Fix ${pod} routing/receipt parity before re-running`;
    case "PENDING_RECEIPT":
    default:
      return `Gated (enabled: false); verify ${pod} receipt < 2026-01-01`;
  }
}

export interface CdxRunIteration {
  ts?: string;
  set: string;
  pod?: string;
  clock?: string;
  pit_rule?: string;
  target?: string;
  mode?: string;
  status: string;
  failure_axis?: string;
  exit_code?: number | null;
  revisit_condition?: string;
}

export interface CdxLineagePayload {
  totalSets: number;
  totalIterations: number;
  nodes: LineageSetNode[];
  runsBySet: Record<string, CdxRunIteration[]>;
}

export function loadCdxLineageNodes(): CdxLineagePayload {
  if (!fs.existsSync(TRACKER_PATH)) {
    return { totalSets: 0, totalIterations: 0, nodes: [], runsBySet: {} };
  }

  const doc = JSON.parse(fs.readFileSync(TRACKER_PATH, "utf-8")) as {
    total_sets?: number;
    total_iterations?: number;
    sets?: Array<Record<string, unknown>> | Record<string, Record<string, unknown>>;
  };

  const rawSets: Array<Record<string, unknown>> = Array.isArray(doc.sets)
    ? doc.sets
    : doc.sets && typeof doc.sets === "object"
      ? Object.entries(doc.sets).map(([set, val]) => ({
          set,
          ...(val && typeof val === "object" ? val : {}),
        }))
      : [];

  const latestBySet = new Map<string, Record<string, unknown>>();
  if (fs.existsSync(RUNS_PATH)) {
    for (const line of fs.readFileSync(RUNS_PATH, "utf-8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as Record<string, unknown>;
        const label = String(row.set ?? row.set_name ?? "");
        if (label) latestBySet.set(label, row);
      } catch {
        // ignore partial tail line
      }
    }
  }

  const nodes: LineageSetNode[] = rawSets.map((entry, idx) => {
    const setLabel = String(entry.set ?? entry.name ?? `Set ${idx + 1}`);
    const pod = String(entry.pod ?? "macro_etf_1d");
    const rec = entry as Record<string, unknown>;
    const status = normalizeStatus(rec.latest_status);
    const iters = Number(rec.iterations_total ?? rec.iterations ?? 0);
    const lastRun = latestBySet.get(setLabel);

    const failureAxis =
      status === "ERROR_ENV"
        ? "ROUTING_OR_ENV"
        : status === "REJECTED"
          ? "BH_FDR_GATE"
          : status === "PENDING_RECEIPT"
            ? "RECEIPT_MISSING"
            : undefined;

    const pivotDelta =
      typeof lastRun?.revisit_condition === "string" && lastRun.revisit_condition
        ? undefined
        : typeof lastRun?.mode === "string"
          ? `mode=${String(lastRun.mode)}`
          : undefined;

    return {
      id: `set-${idx + 1}`,
      setLabel,
      pod,
      iters,
      status,
      failureAxis,
      pivotDelta,
      nextStep: defaultNextStep(status, pod),
      revisitCondition:
        typeof lastRun?.revisit_condition === "string"
          ? lastRun.revisit_condition
          : typeof rec.notes === "string"
            ? rec.notes
            : undefined,
    };
  });

  const runsPath = path.resolve(process.cwd(), "..", "data", "cdx_no_db_runs.jsonl");
  const rawRuns: unknown[] = fs.existsSync(runsPath)
    ? fs
        .readFileSync(runsPath, "utf8")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line) as unknown;
          } catch {
            return null;
          }
        })
        .filter((item): item is unknown => item !== null)
    : [];

  const runsBySet: Record<string, CdxRunIteration[]> = {};
  for (const row of rawRuns) {
    if (!row || typeof row !== "object") continue;
    const rec = row as Record<string, unknown>;
    const setKey = String(rec.set ?? rec.set_label ?? "").trim();
    if (!setKey) continue;
    const iter: CdxRunIteration = {
      ts: typeof rec.ts_utc === "string" ? rec.ts_utc : typeof rec.ts === "string" ? rec.ts : undefined,
      set: setKey,
      pod: typeof rec.pod === "string" ? rec.pod : undefined,
      clock: typeof rec.clock === "string" ? rec.clock : undefined,
      pit_rule: typeof rec.pit_rule === "string" ? rec.pit_rule : undefined,
      target: typeof rec.target === "string" ? rec.target : undefined,
      mode: typeof rec.mode === "string" ? rec.mode : undefined,
      status: String(rec.status ?? "PROCEED_OR_STRUCTURE"),
      failure_axis: typeof rec.failure_axis === "string" ? rec.failure_axis : undefined,
      exit_code: typeof rec.exit_code === "number" ? rec.exit_code : null,
      revisit_condition:
        typeof rec.revisit_condition === "string" ? rec.revisit_condition : undefined,
    };
    (runsBySet[setKey] ??= []).push(iter);
  }
  for (const key of Object.keys(runsBySet)) {
    runsBySet[key].sort((a, b) => (a.ts ?? "").localeCompare(b.ts ?? ""));
  }

  return {
    totalSets: Number(doc.total_sets ?? nodes.length),
    totalIterations: Number(doc.total_iterations ?? 0),
    nodes,
    runsBySet,
  };
}
