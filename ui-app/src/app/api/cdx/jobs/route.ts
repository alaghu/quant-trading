import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const PY_BIN = path.join(REPO_ROOT, ".venv", "bin", "python");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "pattern_scan.py");
const JOBS_DIR = "/tmp/cdx_jobs";

const ALLOWED_MODES = new Set([
"next_day_ret",
  "next_day_abs_ret",
  "same_day_hedge",
  "staircase",
  "overnight_vs_intraday",
  "hmm_entropy_regime",
  "lead_lag_coint",
]);

function readJobs() {
  if (!fs.existsSync(JOBS_DIR)) return [];
  return fs
    .readdirSync(JOBS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(JOBS_DIR, f), "utf-8"));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(b.started_at ?? "").localeCompare(String(a.started_at ?? "")))
    .slice(0, 25);
}

export async function GET() {
  return NextResponse.json({ jobs: readJobs() });
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const target = String(body.target ?? "QQQ").toUpperCase().replace(/[^A-Z0-9._-]/g, "");
  const mode = String(body.mode ?? "next_day_ret");
  const source = body.source === "cron" ? "cron" : "manual";

  if (!target || !ALLOWED_MODES.has(mode)) {
    return NextResponse.json({ error: "Invalid target or mode" }, { status: 400 });
  }

  fs.mkdirSync(JOBS_DIR, { recursive: true });
  const jobId = `job_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const statusPath = path.join(JOBS_DIR, `${jobId}.json`);
  const logPath = path.join(JOBS_DIR, `${jobId}.log`);

  const initial = {
    job_id: jobId,
    status: "RUNNING",
    target,
    mode,
    source,
    lockbox_date: "2026-01-01",
    started_at: new Date().toISOString(),
    run_id: null,
    exit_code: null,
  };
  fs.writeFileSync(statusPath, JSON.stringify(initial, null, 2));

  const logFd = fs.openSync(logPath, "a");
  const child = spawn(
    PY_BIN,
    [SCRIPT_PATH, "--target", target, "--mode", mode, "--source", source],
    {
      cwd: REPO_ROOT,
      detached: true,
      stdio: ["ignore", logFd, logFd],
    }
  );
  fs.closeSync(logFd);
  child.unref();

  child.on("exit", (code) => {
    try {
      const logText = fs.existsSync(logPath) ? fs.readFileSync(logPath, "utf-8") : "";
      const match = logText.match(/run_id=([A-Za-z0-9_.-]+)/);
      const prev = fs.existsSync(statusPath)
        ? (JSON.parse(fs.readFileSync(statusPath, "utf-8")) as Record<string, unknown>)
        : initial;
      const parsedRunId = match && match[1] !== "null" ? match[1] : null;
      const next = {
        ...prev,
        status: code === 0 ? "COMPLETED" : "FAILED",
        exit_code: code ?? 1,
        run_id: parsedRunId ?? prev.run_id ?? null,
        finished_at: new Date().toISOString(),
      };
      fs.writeFileSync(statusPath, JSON.stringify(next, null, 2));
    } catch {
      // ignore status write errors on exit
    }
  });

  return NextResponse.json(initial, { status: 202 });
}
