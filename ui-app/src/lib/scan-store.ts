import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import type {
  GateAuditSummary,
  ParsedStructureMetrics,
  RunDetail,
  RunEnrichment,
  RunFilters,
  RunSummary,
  ScanCheck,
  ScanFeature,
  ScanRun,
  StaircaseSummaryRow,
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
export const STAIRCASE_DIR = path.resolve(
  process.cwd(),
  process.env.PATTERN_STAIRCASE_DIR ?? "../data/pattern_staircase_runs"
);
export const TRIAL_LEDGER_PATH = path.resolve(
  process.cwd(),
  process.env.RESEARCH_TRIAL_LEDGER_PATH ?? "../data/research_trial_ledger.jsonl"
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

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseNum(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseBool(raw: string | undefined): boolean {
  if (!raw) return false;
  const v = raw.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

function readStaircaseRollups(): StaircaseSummaryRow[] {
  if (!fs.existsSync(STAIRCASE_DIR)) return [];
  const files = fs
    .readdirSync(STAIRCASE_DIR)
    .filter((f) => /^staircase_.*_2024_2025_IS\.csv$/i.test(f))
    .sort();

  const rows: StaircaseSummaryRow[] = [];
  for (const fileName of files) {
    const fullPath = path.join(STAIRCASE_DIR, fileName);
    const lines = fs
      .readFileSync(fullPath, "utf-8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) continue;

    const headers = parseCsvLine(lines[0]);
    const idx = (name: string) => headers.indexOf(name);
    const records = lines.slice(1).map(parseCsvLine);

    const stem = fileName.replace(/^staircase_/i, "").replace(/_2024_2025_IS\.csv$/i, "");
    const [symRaw, ...modeParts] = stem.split("_");
    const symbol = (symRaw || "UNKNOWN").toUpperCase();
    const mode = modeParts.join("_") || "unknown";

    const bhIdx = idx("bh_pass");
    const pBhIdx = idx("p_bh_adj");
    const tIdx = idx("T");
    const rhoIdx = idx("spearman_rho");
    const spreadIdx = idx("q5_minus_q1");
    const monoIdx = idx("strict_monotonic");
    const factorIdx = idx("factor");

    let bhPassCount = 0;
    let minPBh: number | null = null;
    let maxT: number | null = null;
    let anyMono = false;
    let topRow = records[0];

    for (const r of records) {
      if (bhIdx >= 0 && parseBool(r[bhIdx])) bhPassCount += 1;
      if (monoIdx >= 0 && parseBool(r[monoIdx])) anyMono = true;
      const tVal = tIdx >= 0 ? parseNum(r[tIdx]) : null;
      if (tVal !== null && (maxT === null || tVal > maxT)) maxT = tVal;

      const pVal = pBhIdx >= 0 ? parseNum(r[pBhIdx]) : null;
      if (pVal !== null && (minPBh === null || pVal < minPBh)) {
        minPBh = pVal;
        topRow = r;
      }
    }

    const totalFactors = records.length;
    const decision: StaircaseSummaryRow["decision"] =
      bhPassCount > 0 && anyMono ? "Proceed to next step" : "Rejected";

    rows.push({
      symbol,
      mode,
      file_name: fileName,
      T: maxT,
      bh_pass_count: bhPassCount,
      total_factors: totalFactors,
      bh_pass: `${bhPassCount}/${totalFactors}`,
      min_p_bh: minPBh,
      top_factor: factorIdx >= 0 && topRow ? topRow[factorIdx] || null : null,
      top_rho: rhoIdx >= 0 && topRow ? parseNum(topRow[rhoIdx]) : null,
      q5_minus_q1: spreadIdx >= 0 && topRow ? parseNum(topRow[spreadIdx]) : null,
      strict_monotonic: anyMono,
      decision,
    });
  }

  return rows;
}

function hasLedgerRejection(patternCode: string): boolean {
  if (!fs.existsSync(TRIAL_LEDGER_PATH)) return false;
  try {
    const raw = fs.readFileSync(TRIAL_LEDGER_PATH, "utf-8");
    return raw.includes(patternCode) && /reject/i.test(raw);
  } catch {
    return false;
  }
}

function buildRunEnrichment(run: ScanRun, checks: ScanCheck[]): RunEnrichment {
  const staircaseAll = readStaircaseRollups();
  const matchedStaircase = staircaseAll.filter(
    (s) => s.symbol.toUpperCase() === run.target_symbol.toUpperCase()
  );
  const staircase0301 = matchedStaircase.length > 0 ? matchedStaircase : staircaseAll;

  const findCheck = (code: string) => checks.find((c) => c.pattern_code === code);
  const c01 = findCheck("01_01");
  const c02 = findCheck("02_01");
  const c03 = findCheck("03_01");
  const c04 = findCheck("04_01");

  const sc03Pass = staircase0301.some((s) => s.decision === "Proceed to next step");
  const sc03SummaryText =
    staircase0301.length > 0
      ? staircase0301
          .map((s) => `${s.symbol}:${s.mode} bh=${s.bh_pass} mono=${s.strict_monotonic}`)
          .join(" · ")
      : "No 03_01 IS CSVs found";

  const gateAudit: RunEnrichment["gate_audit"] = {
    "01_01": {
      code: "01_01",
      status: c01 ? (c01.decision as GateAuditSummary["status"]) : "DONE",
      source: c01 ? "scan_checks" : "ledger_lock",
      note: c01?.next_spec_raw || "m=0 IS structure baseline",
    },
    "02_01": {
      code: "02_01",
      status: c02 ? (c02.decision as GateAuditSummary["status"]) : "DONE",
      source: c02 ? "scan_checks" : "ledger_lock",
      note: c02?.next_spec_raw || "Attribution screen completed",
    },
    "03_01": {
      code: "03_01",
      status: c03
        ? (c03.decision as GateAuditSummary["status"])
        : staircase0301.length > 0
          ? sc03Pass
            ? "Proceed to next step"
            : "REJECTED"
          : "REJECTED",
      source: c03 ? "scan_checks" : "staircase_csv",
      note: sc03SummaryText,
    },
    "04_01": {
      code: "04_01",
      status: c04 ? (c04.decision as GateAuditSummary["status"]) : "REJECTED",
      source: c04 ? "scan_checks" : "ledger_lock",
      note: hasLedgerRejection("04_01")
        ? "Locked REJECTED in research_trial_ledger.jsonl (2024–2025 IS)"
        : "Locked REJECTED lineage (2024–2025 IS)",
    },
  };

  return {
    staircase_03_01: staircase0301,
    gate_audit: gateAudit,
    lockbox_sealed: true,
  };
}

const LEGACY_PATTERN_TO_STAGE: Record<string, string> = {
  "01_01": "structure_010",
  "01_02": "structure_012",
  "06_01": "structure_020",
  "02_01": "screen_010",
  "05_01": "screen_020",
  "03_01": "strategy_010",
};

function normalizeStageCode(patternCode: string | null | undefined, stageCode?: string | null): string {
  if (stageCode && stageCode.trim()) return stageCode.trim();
  const key = String(patternCode ?? "").trim();
  return LEGACY_PATTERN_TO_STAGE[key] ?? key;
}

function normalizeGateTier(tier: string | null | undefined): string {
  const raw = (tier ?? "").trim();
  if (raw === "STRATEGY_GATE") return "STRATEGY";
  return raw || "UNKNOWN";
}

function enrichCheck(check: ScanCheck): ScanCheck {
  return {
    ...check,
    stage_code: normalizeStageCode(check.pattern_code, check.stage_code),
    gate_tier: normalizeGateTier(check.gate_tier),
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
        stage_code: normalizeStageCode(String(c.pattern_code ?? ""), c.stage_code ? String(c.stage_code) : null),
        pattern_name: String(c.pattern_name ?? ""),
        gate_tier: normalizeGateTier(String(c.gate_tier ?? "")),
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
      stage_code: normalizeStageCode(String(f.pattern_code ?? "02_01"), f.stage_code ? String(f.stage_code) : null),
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
      records.push({ ...run, checks, features, enrichment: buildRunEnrichment(run, checks) });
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
      .map((r) => {
        const checks = (r.checks ?? []).map(enrichCheck);
        return { ...r, checks, enrichment: buildRunEnrichment(r, checks) };
      })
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
    const checks = (pyRes.detail.checks ?? []).map(enrichCheck);
    return {
      source: "sqlite-ro",
      detail: {
        ...pyRes.detail,
        checks,
        features: pyRes.detail.features ?? [],
        enrichment: buildRunEnrichment(pyRes.detail, checks),
      },
    };
  }

  const fallback = readFromJsonl({ limit: 500 }).find((r) => r.run_id === runId);
  if (!fallback) return { source: "not_found", detail: null };
  return { source: "jsonl", detail: fallback };
}
