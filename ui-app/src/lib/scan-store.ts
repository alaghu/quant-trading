import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type {
  ParsedStructureMetrics,
  RunDetail,
  RunFilters,
  RunSummary,
  ScanCheck,
  ScanFeature,
  ScanRun,
} from "@/types/pattern-scan";

const REPO_ROOT = path.resolve(process.cwd(), "..");
export const DB_PATH = path.resolve(
  process.cwd(),
  process.env.PATTERN_SCAN_DB_PATH ?? "../data/pattern_scan_runs.db"
);
export const JSONL_PATH = path.resolve(
  process.cwd(),
  process.env.PATTERN_SCAN_JSONL_PATH ?? "../data/pattern_scan_runs.jsonl"
);
const PY_BIN = path.join(REPO_ROOT, ".venv", "bin", "python");

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function enrichCheck(check: ScanCheck): ScanCheck {
  return {
    ...check,
    metrics_parsed: safeParseJson<ParsedStructureMetrics>(check.metrics_json, {}),
  };
}

function matchesFilters(run: ScanRun, checks: ScanCheck[], filters: RunFilters): boolean {
  if (filters.run_date_pt && run.run_date_pt !== filters.run_date_pt) return false;
  if (filters.source_tag && run.source_tag !== filters.source_tag) return false;
  if (
    filters.target_symbol &&
    run.target_symbol.toUpperCase() !== filters.target_symbol.toUpperCase()
  ) {
    return false;
  }
  if (filters.target_mode && run.target_mode !== filters.target_mode) return false;
  if (filters.pattern_code && !checks.some((c) => c.pattern_code === filters.pattern_code)) {
    return false;
  }
  if (filters.decision && !checks.some((c) => c.decision === filters.decision)) return false;
  return true;
}

function readFromJsonl(filters: RunFilters): RunDetail[] {
  if (!fs.existsSync(JSONL_PATH)) return [];
  const lines = fs.readFileSync(JSONL_PATH, "utf-8").split(/\r?\n/).filter(Boolean);
  const records: RunDetail[] = [];

  for (const line of lines) {
    const rec = safeParseJson<Record<string, unknown> | null>(line, null);
    if (!rec || typeof rec.run_id !== "string") continue;

    const run: ScanRun = {
      run_id: String(rec.run_id),
      run_ts_utc: String(rec.run_ts_utc ?? ""),
      run_date_pt: String(rec.run_date_pt ?? ""),
      run_date_et: String(rec.run_date_et ?? ""),
      source_tag: String(rec.source_tag ?? "manual"),
      input_file: String(rec.input_file ?? ""),
      lockbox_date: String(rec.lockbox_date ?? "2026-01-01"),
      target_symbol: String(rec.target_symbol ?? "UNKNOWN"),
      target_mode: String(rec.target_mode ?? "UNKNOWN"),
      elapsed_sec: typeof rec.elapsed_sec === "number" ? rec.elapsed_sec : null,
      csv_path: typeof rec.csv_path === "string" ? rec.csv_path : null,
      cli_args_json: JSON.stringify(rec.cli_args ?? {}),
    };

    const rawChecks = Array.isArray(rec.checks) ? (rec.checks as Array<Record<string, unknown>>) : [];
    const checks: ScanCheck[] = rawChecks.map((c) => {
      const metricsObj =
        c.metrics && typeof c.metrics === "object"
          ? (c.metrics as ParsedStructureMetrics)
          : safeParseJson<ParsedStructureMetrics>(String(c.metrics_json ?? "{}"), {});
      return {
        run_id: run.run_id,
        pattern_code: String(c.pattern_code ?? ""),
        pattern_name: String(c.pattern_name ?? ""),
        gate_tier: String(c.gate_tier ?? ""),
        m: Number(c.m ?? 0),
        bh_method: c.bh_method ? String(c.bh_method) : null,
        bh_pass_count: typeof c.bh_pass_count === "number" ? c.bh_pass_count : null,
        decision: String(c.decision ?? "UNKNOWN"),
        next_scope: c.next_scope ? String(c.next_scope) : null,
        next_assets: c.next_assets ? String(c.next_assets) : null,
        next_time_axis: c.next_time_axis ? String(c.next_time_axis) : null,
        next_params: c.next_params ? String(c.next_params) : null,
        next_spec_raw: String(c.next_spec_raw ?? ""),
        n_rows: typeof c.n_rows === "number" ? c.n_rows : null,
        n_cols: typeof c.n_cols === "number" ? c.n_cols : null,
        metrics_json: JSON.stringify(metricsObj),
        metrics_parsed: metricsObj,
      };
    });

    const rawFeatures = Array.isArray(rec.features) ? (rec.features as Array<Record<string, unknown>>) : [];
    const features: ScanFeature[] = rawFeatures.map((f) => ({
      run_id: run.run_id,
      pattern_code: String(f.pattern_code ?? "02_01"),
      target_symbol: run.target_symbol,
      target_mode: run.target_mode,
      feature: String(f.feature ?? ""),
      mi_nats: typeof f.mi_nats === "number" ? f.mi_nats : null,
      mi_ceil_blk95: typeof f.mi_ceil_blk95 === "number" ? f.mi_ceil_blk95 : null,
      spearman_rho: typeof f.spearman_rho === "number" ? f.spearman_rho : null,
      p_raw: typeof f.p_raw === "number" ? f.p_raw : null,
      p_bh_adj: typeof f.p_bh_adj === "number" ? f.p_bh_adj : null,
      bh_pass: f.bh_pass === true || f.bh_pass === 1 ? 1 : 0,
      lasso_beta: typeof f.lasso_beta === "number" ? f.lasso_beta : null,
      kept: f.kept === true || f.kept === 1 ? 1 : 0,
      verdict: f.verdict ? String(f.verdict) : null,
      closest_twin: f.closest_twin ? String(f.closest_twin) : null,
      companion_check: f.companion_check ? String(f.companion_check) : null,
    }));

    if (matchesFilters(run, checks, filters)) {
      records.push({ ...run, checks, features });
    }
  }

  records.sort((a, b) => b.run_ts_utc.localeCompare(a.run_ts_utc));
  return records.slice(0, filters.limit ?? 100);
}

function readSqliteViaPython(mode: "list" | "detail", payload: Record<string, unknown>): unknown {
  if (!fs.existsSync(DB_PATH) || !fs.existsSync(PY_BIN)) return null;
  const script = `
import json, sqlite3, sys
db_path = sys.argv[1]
mode = sys.argv[2]
req = json.loads(sys.argv[3])
conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
conn.row_factory = sqlite3.Row
try:
    if mode == "list":
        limit = int(req.get("limit") or 50)
        rows = [dict(r) for r in conn.execute("SELECT * FROM scan_runs ORDER BY run_ts_utc DESC LIMIT ?", (limit,))]
        ids = [r["run_id"] for r in rows]
        checks_by_run = {k: [] for k in ids}
        if ids:
            q = ",".join("?" for _ in ids)
            for c in conn.execute(f"SELECT * FROM scan_checks WHERE run_id IN ({q}) ORDER BY pattern_code ASC", ids):
                checks_by_run[c["run_id"]].append(dict(c))
        for r in rows:
            r["checks"] = checks_by_run.get(r["run_id"], [])
        print(json.dumps({"runs": rows}))
    else:
        run_id = req["run_id"]
        r = conn.execute("SELECT * FROM scan_runs WHERE run_id = ?", (run_id,)).fetchone()
        if not r:
            print(json.dumps({"detail": None}))
        else:
            d = dict(r)
            d["checks"] = [dict(c) for c in conn.execute("SELECT * FROM scan_checks WHERE run_id = ? ORDER BY pattern_code ASC", (run_id,))]
            d["features"] = [dict(f) for f in conn.execute("SELECT * FROM scan_features WHERE run_id = ? ORDER BY COALESCE(mi_nats, -1) DESC, feature ASC", (run_id,))]
            print(json.dumps({"detail": d}))
finally:
    conn.close()
`;
  try {
    const out = execFileSync(PY_BIN, ["-c", script, DB_PATH, mode, JSON.stringify(payload)], {
      encoding: "utf-8",
      timeout: 5000,
    });
    return JSON.parse(out);
  } catch {
    return null;
  }
}

export function listRuns(filters: RunFilters = {}): {
  source: "sqlite-ro" | "jsonl" | "empty";
  runs: RunSummary[];
} {
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 500);
  const pyRes = readSqliteViaPython("list", { limit }) as { runs?: RunSummary[] } | null;
  if (pyRes && Array.isArray(pyRes.runs) && pyRes.runs.length > 0) {
    const filtered = pyRes.runs
      .map((r) => ({ ...r, checks: (r.checks ?? []).map(enrichCheck) }))
      .filter((r) => matchesFilters(r, r.checks, filters))
      .slice(0, limit);
    return { source: "sqlite-ro", runs: filtered };
  }

  const jsonlRuns = readFromJsonl({ ...filters, limit });
  if (jsonlRuns.length > 0) {
    return { source: "jsonl", runs: jsonlRuns.map(({ features: _f, ...summary }) => summary) };
  }
  return { source: "empty", runs: [] };
}

export function getRunDetail(runId: string): {
  source: "sqlite-ro" | "jsonl" | "not_found";
  detail: RunDetail | null;
} {
  const pyRes = readSqliteViaPython("detail", { run_id: runId }) as { detail?: RunDetail | null } | null;
  if (pyRes && pyRes.detail) {
    return {
      source: "sqlite-ro",
      detail: {
        ...pyRes.detail,
        checks: (pyRes.detail.checks ?? []).map(enrichCheck),
        features: pyRes.detail.features ?? [],
      },
    };
  }

  const fallback = readFromJsonl({ limit: 500 }).find((r) => r.run_id === runId);
  if (!fallback) return { source: "not_found", detail: null };
  return { source: "jsonl", detail: fallback };
}
