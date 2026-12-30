import { execFileSync } from "node:child_process";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const REPO_ROOT = path.resolve(process.cwd(), "..");
const PY_BIN = path.join(REPO_ROOT, ".venv", "bin", "python");
const SCRIPT_PATH = path.join(REPO_ROOT, "scripts", "pattern_scan.py");

export interface DiscoveryModeSpec {
  mode: string;
  pattern_code: string;
  stage_code: string;
  gate_tier: string;
  implemented: boolean;
  description: string;
}

export async function GET() {
  try {
    const raw = execFileSync(PY_BIN, [SCRIPT_PATH, "--list-modes"], {
      cwd: REPO_ROOT,
      encoding: "utf-8",
      timeout: 10000,
    });
    const modes = JSON.parse(raw) as DiscoveryModeSpec[];
    return NextResponse.json({ modes });
  } catch (err) {
    return NextResponse.json(
      { error: "Failed to load discovery modes", detail: String(err) },
      { status: 500 }
    );
  }
}
