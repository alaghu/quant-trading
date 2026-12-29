import fs from "node:fs";
import path from "node:path";

export interface PaperNamespaceSummary {
  env: "paper";
  strategy: string;
  dir: string;
  state: Record<string, unknown>;
  tracked_count: number;
  latest_session: Record<string, unknown> | null;
  recent_sessions: Record<string, unknown>[];
  recent_events: Record<string, unknown>[];
  recent_candidates: Record<string, unknown>[];
  candidate_stats: { total: number; accepted: number; rejected: number };
  err_log_bytes: number;
  stdout_log_bytes: number;
}

export const PAPER_DATA_DIR = path.resolve(
  process.cwd(),
  process.env.PAPER_DATA_DIR ?? "../data/paper"
);

const PAPER_STRATEGIES = ["qullamaggie_orb_v2", "qullamaggie_orb_v3"] as const;

function readJsonSafe(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) return {};
  try {
    const raw = fs.readFileSync(filePath, "utf-8").trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function readJsonlTail(filePath: string, limit = 50): Record<string, unknown>[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const rows: Record<string, unknown>[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        const parsed = JSON.parse(line);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          rows.push(parsed as Record<string, unknown>);
        }
      } catch {
        // skip in-flight tail line
      }
    }
    return rows;
  } catch {
    return [];
  }
}

function fileSizeSafe(filePath: string): number {
  try {
    return fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  } catch {
    return 0;
  }
}

function resolveStrategyDir(strategy: string): string {
  const direct = path.join(PAPER_DATA_DIR, strategy);
  if (fs.existsSync(direct)) return direct;
  const nested = path.join(PAPER_DATA_DIR, "paper", strategy);
  return fs.existsSync(nested) ? nested : direct;
}

export function getPaperRunnerSnapshot(opts?: { tailLimit?: number; sessionDate?: string }) {
  const tailLimit = Math.min(Math.max(opts?.tailLimit ?? 50, 1), 500);
  const sessionDate = opts?.sessionDate?.trim();

  const namespaces: PaperNamespaceSummary[] = PAPER_STRATEGIES.map((strategy) => {
    const nsDir = resolveStrategyDir(strategy);
    const state = readJsonSafe(path.join(nsDir, "state.json"));
    const filterDate = (rows: Record<string, unknown>[]) =>
      sessionDate ? rows.filter((r) => String(r.session_date ?? "") === sessionDate) : rows;

    const recentSessions = filterDate(readJsonlTail(path.join(nsDir, "sessions.jsonl"), tailLimit));
    const recentEvents = filterDate(readJsonlTail(path.join(nsDir, "events.jsonl"), tailLimit));
    const recentCandidates = filterDate(readJsonlTail(path.join(nsDir, "candidates.jsonl"), tailLimit));
    const accepted = recentCandidates.filter((c) => c.accepted === true || c.accepted === 1).length;

    const prefix = strategy === "qullamaggie_orb_v2" ? "paper_orb_v2" : "paper_orb_v3";
    return {
      env: "paper",
      strategy,
      dir: nsDir,
      state,
      tracked_count: Object.keys(state).length,
      latest_session: recentSessions.at(-1) ?? null,
      recent_sessions: recentSessions,
      recent_events: recentEvents,
      recent_candidates: recentCandidates,
      candidate_stats: {
        total: recentCandidates.length,
        accepted,
        rejected: Math.max(recentCandidates.length - accepted, 0),
      },
      err_log_bytes:
        fileSizeSafe(path.join(nsDir, "stderr.log")) ||
        fileSizeSafe(path.join(PAPER_DATA_DIR, `${prefix}.err.log`)),
      stdout_log_bytes:
        fileSizeSafe(path.join(nsDir, "stdout.log")) ||
        fileSizeSafe(path.join(PAPER_DATA_DIR, `${prefix}.log`)),
    };
  });

  return { env: "paper" as const, paper_dir: PAPER_DATA_DIR, namespaces };
}
