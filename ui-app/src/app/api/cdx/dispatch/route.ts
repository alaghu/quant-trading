import { NextRequest, NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";

export const dynamic = "force-dynamic";
const execFileAsync = promisify(execFile);

const REPO_ROOT = path.resolve(process.cwd(), "..");
const PY_BIN = path.join(REPO_ROOT, ".venv", "bin", "python");
const OUT_ROOT = "/tmp/cdx_ui_runs";

const ALLOWED_MODES = new Set([
  "next_day_abs_ret",
  "next_day_ret",
  "same_day_hedge",
  "staircase",
  "overnight_vs_intraday",
  "hmm_entropy_regime",
]);

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      target?: string;
      mode?: string;
      lockboxDate?: string;
      freshDiscovery?: boolean;
    };

    const target = (body.target ?? "QQQ").toUpperCase().replace(/[^A-Z0-9._-]/g, "");
    const mode = String(body.mode ?? "");
    const lockboxDate = /^\d{4}-\d{2}-\d{2}$/.test(body.lockboxDate ?? "")
      ? body.lockboxDate!
      : "2026-01-01";

    if (!ALLOWED_MODES.has(mode)) {
      return NextResponse.json(
        { error: `Unsupported mode: ${mode}`, allowed: Array.from(ALLOWED_MODES) },
        { status: 400 }
      );
    }

    fs.mkdirSync(OUT_ROOT, { recursive: true });
    const runId = `${new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15)}Z_${target}_${mode}_dryrun`;
    const outDir = path.join(OUT_ROOT, runId);
    fs.mkdirSync(outDir, { recursive: true });

    // Delegate existing 4 CLI modes to scripts/pattern_scan.py with --no-db
    if (
      mode === "next_day_abs_ret" ||
      mode === "next_day_ret" ||
      mode === "same_day_hedge" ||
      mode === "staircase"
    ) {
      const { stdout, stderr } = await execFileAsync(
        PY_BIN,
        [
          path.join(REPO_ROOT, "scripts", "pattern_scan.py"),
          "--target",
          target,
          "--mode",
          mode,
          "--lockbox-date",
          lockboxDate,
          "--no-db",
        ],
        { cwd: REPO_ROOT, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 }
      );

      const summary = {
        run_id: runId,
        target,
        mode,
        lockbox_date: lockboxDate,
        fresh_discovery: Boolean(body.freshDiscovery),
        mutates_db: false,
        runner: "scripts/pattern_scan.py --no-db",
        stdout_tail: stdout.slice(-2000),
        stderr_tail: stderr.slice(-1000),
      };
      fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
      return NextResponse.json(summary);
    }

    // Standalone IS-only dry runs for 01_02 (overnight_vs_intraday) and 06_01 (hmm_entropy_regime)
    const pyScript = `
import json, math, sys
import numpy as np
import polars as pl

target, mode, lockbox = sys.argv[1], sys.argv[2], sys.argv[3]
df = pl.read_parquet("data/macro_universe_1d.parquet")
df_is = df.filter(pl.col("date").cast(pl.Utf8).str.slice(0, 10) < lockbox)
res = {"target": target, "mode": mode, "lockbox_date": lockbox, "is_rows": int(df_is.height), "mutates_db": False}

if mode == "overnight_vs_intraday":
    sub = df_is.filter(pl.col("symbol") == target).sort("date")
    o = sub["open"].to_numpy().astype(float)
    c = sub["close"].to_numpy().astype(float)
    on_ret = np.log(np.clip(o[1:], 1e-9, None) / np.clip(c[:-1], 1e-9, None))
    id_ret = np.log(np.clip(c[1:], 1e-9, None) / np.clip(o[1:], 1e-9, None))
    res.update({
        "n_obs": int(len(on_ret)),
        "overnight_vol_ann": round(float(np.std(on_ret) * np.sqrt(252)), 4),
        "intraday_vol_ann": round(float(np.std(id_ret) * np.sqrt(252)), 4),
        "on_id_corr": round(float(np.corrcoef(on_ret, id_ret)[0, 1]), 4),
        "status": "DRY_RUN_COMPLETE",
    })
else:
    sub = df_is.filter(pl.col("symbol") == target).sort("date")
    c = sub["close"].to_numpy().astype(float)
    rets = np.diff(np.log(np.clip(c, 1e-9, None)))
    rv20 = np.array([np.std(rets[max(0, i-19):i+1]) for i in range(len(rets))])
    mu = np.array([np.percentile(rv20, 30), np.percentile(rv20, 80)])
    var = np.array([max(np.var(rv20[rv20 <= mu[0]]), 1e-6), max(np.var(rv20[rv20 > mu[0]]), 1e-6)])
    trans = np.array([[0.92, 0.08], [0.12, 0.88]])
    prob = np.array([0.5, 0.5])
    states = []
    for x in rv20:
        pred = prob @ trans
        lik = np.exp(-0.5 * ((x - mu) ** 2) / var) / np.sqrt(2 * np.pi * var)
        prob = pred * lik
        prob = prob / max(prob.sum(), 1e-12)
        states.append(int(np.argmax(prob)))
    states = np.array(states)
    d = 3
    counts = {}
    for i in range(len(rets) - d + 1):
        k = tuple(np.argsort(rets[i:i+d]))
        counts[k] = counts.get(k, 0) + 1
    tot = sum(counts.values()) or 1
    h_perm = -sum((v / tot) * math.log(v / tot) for v in counts.values()) / math.log(math.factorial(d))
    res.update({
        "n_obs": int(len(rets)),
        "method": "causal_forward_filtered_fallback",
        "state0_occ": round(float((states == 0).mean()), 4),
        "state1_occ": round(float((states == 1).mean()), 4),
        "norm_perm_entropy_d3": round(float(h_perm), 4),
        "status": "DRY_RUN_COMPLETE",
    })

print(json.dumps(res))
`;

    const { stdout } = await execFileAsync(
      PY_BIN,
      ["-c", pyScript, target, mode, lockboxDate],
      { cwd: REPO_ROOT, timeout: 30_000 }
    );
    const summary = {
      run_id: runId,
      fresh_discovery: Boolean(body.freshDiscovery),
      ...JSON.parse(stdout.trim()),
    };
    fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: "CDX dispatch failed", message: String(err) },
      { status: 500 }
    );
  }
}
