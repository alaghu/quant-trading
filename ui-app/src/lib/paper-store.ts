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

function getTodayEtIso(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function formatEtDateHeading(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(dt);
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

export interface PaperRegimePill {
  date: string;
  regime: "BULL" | "BEAR";
  tag: "hist" | "live";
}

export interface PaperMonitorTelemetry {
  checkDateLabel: string;
  regimeLabel: string;
  scheduleNote: string;
  dailyStatus?: string;
  watchlist: string[];
  entriesTodayText: string;
  ordersTodayText: string;
  recentRegimes: PaperRegimePill[];
  bullStreakDays: number;
  bearStreakDays: number;
  regimeSummaryText: string;
  gapSummaryText: string;
  holdSummaryText: string;
  orbWindowText: string;
}

function mergeRegimePillsWithFallback(
  livePills: PaperRegimePill[],
  fallbackPills: PaperRegimePill[],
  limit = 5
): PaperRegimePill[] {
  const byDate = new Map<string, PaperRegimePill>();
  for (const pill of fallbackPills) {
    byDate.set(pill.date, pill);
  }
  for (const pill of livePills) {
    if (pill.date && pill.date !== "unknown") {
      byDate.set(pill.date, pill);
    }
  }
  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-limit);
}

export function getPaperMonitorTelemetry(paperDir: string): PaperMonitorTelemetry {
  const fs = require("node:fs") as typeof import("fs");
  const path = require("node:path") as typeof import("path");

  const fallback: PaperMonitorTelemetry = {
    checkDateLabel: "Monday, Dec 28, 2026",
  dailyStatus: "NOT SCANNED TODAY",
    regimeLabel: "NOT SCANNED TODAY",
    scheduleNote: "Ran 06:15 PT (09:15 ET)",
    watchlist: ["GKOS", "CHTR", "ZS", "LSCC", "ORKA", "QLYS", "CDW", "BIIB", "MANE", "QNT", "DPZ"],
    entriesTodayText: "ORB v2: 0 · ORB v3: 0 (v3 LGBM evals: 0)",
    ordersTodayText: "v2: 0 · v3: 0 (Filled: 0, Active/GTC: 0)",
    bullStreakDays: 1,
    bearStreakDays: 0,
    recentRegimes: [
      { date: "2026-11-25", regime: "BEAR", tag: "hist" },
      { date: "2026-11-27", regime: "BEAR", tag: "hist" },
      { date: "2026-11-30", regime: "BEAR", tag: "hist" },
      { date: "2026-12-24", regime: "BEAR", tag: "live" },
      { date: "2026-12-28", regime: "BULL", tag: "live" },
    ],
    regimeSummaryText: "Bull Mean: 10.86d (IQR 2–12d) · Bear Mean: 6.45d (IQR 1–6d)",
    gapSummaryText: "ORB v2 Gap (BULL): Mean 1.34d · Med 1.0d · IQR 1–1d",
    holdSummaryText: "Hold Duration: Mean 1.7d · Day-1 stop 53.5% · Survivors 3.7d · +3R runners 3.9",
    orbWindowText: "Intraday ORB Window: 09:35–10:30 ET · IS Med 09:35 (IQR 09:35–09:45 ET)",
  };

  try {
    const sessionsFile = path.join(paperDir, "qullamaggie_orb_v2", "sessions.jsonl");
    if (fs.existsSync(sessionsFile)) {
      const lines = fs.readFileSync(sessionsFile, "utf8").trim().split(/\r?\n/).filter(Boolean);
      const allParsed = lines
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, unknown>;
          } catch {
            return null;
          }
        })
        .filter((row): row is Record<string, unknown> => row !== null);

      if (allParsed.length > 0) {
        const latest = allParsed[allParsed.length - 1];
        const wl = Array.isArray(latest.watchlist)
          ? latest.watchlist.map(String).filter(Boolean)
          : fallback.watchlist;
        const isBull = Boolean(latest.qqq_bull);
        const byDate = new Map<string, PaperRegimePill>();
        for (const row of allParsed) {
          const d = String(row.session_date ?? row.date ?? "unknown");
          byDate.set(d, {
            date: d,
            regime: row.qqq_bull ? "BULL" : "BEAR",
            tag: "live",
          });
        }
        const pills: PaperRegimePill[] = Array.from(byDate.values()).slice(-5);
        const activePills = mergeRegimePillsWithFallback(pills, fallback.recentRegimes, 5);
        let bullStreak = 0;
        let bearStreak = 0;
        const latestRegime = activePills.at(-1)?.regime;
        if (latestRegime === "BULL") {
          for (let i = activePills.length - 1; i >= 0 && activePills[i].regime === "BULL"; i--) bullStreak++;
        } else if (latestRegime === "BEAR") {
          for (let i = activePills.length - 1; i >= 0 && activePills[i].regime === "BEAR"; i--) bearStreak++;
        }
        const todayEt = getTodayEtIso();
        const latestSessionDate = String(latest.session_date ?? latest.date ?? "");
        const isTodaySession = latestSessionDate === todayEt;
        const hasErrorToday = isTodaySession && Number(latest.err_log_bytes ?? 0) > 0;
        const dailyStatus = !isTodaySession
          ? "NOT SCANNED TODAY"
          : hasErrorToday
            ? "ERRORED TODAY"
            : "SCANNED";
        const scheduleNote = !isTodaySession
          ? `No ${todayEt} session in sessions.jsonl yet · Latest: ${latestSessionDate || "none"}`
          : hasErrorToday
            ? "Errored today (non-empty err.log) · Check paper_orb_*.err.log"
            : fallback.scheduleNote;

        return {
          ...fallback,
          checkDateLabel: formatEtDateHeading(todayEt),
          dailyStatus,
          scheduleNote,
          regimeLabel: !isTodaySession ? "NOT SCANNED TODAY" : hasErrorToday ? "ERRORED TODAY" : (isBull ? "BULLISH (Active)" : "BEAR / GATED"),
          watchlist: wl.length > 0 ? wl : fallback.watchlist,
          recentRegimes: activePills,
          bullStreakDays: bullStreak,
          bearStreakDays: bearStreak,
        };
      }
    }
  } catch {
    // Keep read-only fallback on malformed/missing JSONL
  }

  return fallback;
}
