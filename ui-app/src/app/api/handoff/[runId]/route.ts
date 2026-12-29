import { NextRequest, NextResponse } from "next/server";
import { getRunDetail, listRuns } from "@/lib/scan-store";
import type { ScanCheck } from "@/types/pattern-scan";

export const dynamic = "force-dynamic";

function parseParamsMap(raw: string | null): Record<string, string> {
  if (!raw) return {};
  const map: Record<string, string> = {};
  for (const part of raw.split(/[;,|]/).map((s) => s.trim()).filter(Boolean)) {
    const [k, ...rest] = part.split("=");
    if (k && rest.length > 0) map[k.trim()] = rest.join("=").trim();
  }
  return map;
}

function diffCheckParams(prev?: ScanCheck, curr?: ScanCheck) {
  const prevMap = parseParamsMap(prev?.next_params ?? null);
  const currMap = parseParamsMap(curr?.next_params ?? null);
  const keys = Array.from(new Set([...Object.keys(prevMap), ...Object.keys(currMap)])).sort();
  return keys.map((key) => ({
    key,
    prior: prevMap[key] ?? null,
    current: currMap[key] ?? null,
    changed: (prevMap[key] ?? null) !== (currMap[key] ?? null),
  }));
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  const { runId } = await context.params;
  if (!runId || runId.length > 160) {
    return NextResponse.json({ error: "Invalid runId" }, { status: 400 });
  }
  const { detail } = getRunDetail(runId);
  if (!detail) {
    return NextResponse.json({ error: "Run not found" }, { status: 404 });
  }

  const siblings = listRuns({
    target_symbol: detail.target_symbol,
    target_mode: detail.target_mode,
    limit: 25,
  }).runs;
  const idx = siblings.findIndex((r) => r.run_id === detail.run_id);
  const priorSummary = idx >= 0 ? siblings[idx + 1] : undefined;
  const priorDetail = priorSummary ? getRunDetail(priorSummary.run_id).detail : null;

  const checksWithDiff = detail.checks.map((chk) => {
    const priorChk = priorDetail?.checks.find((c) => c.pattern_code === chk.pattern_code);
    return {
      pattern_code: chk.pattern_code,
      pattern_name: chk.pattern_name,
      gate_tier: chk.gate_tier,
      decision: chk.decision,
      bh_pass_count: chk.bh_pass_count,
      next_spec_raw: chk.next_spec_raw,
      next_scope: chk.next_scope,
      next_assets: chk.next_assets,
      next_time_axis: chk.next_time_axis,
      next_params: chk.next_params,
      prior_run_id: priorDetail?.run_id ?? null,
      prior_next_params: priorChk?.next_params ?? null,
      params_diff: diffCheckParams(priorChk, chk),
    };
  });

  const handoff = {
    schema_version: "1.0",
    run_id: detail.run_id,
    prior_run_id: priorDetail?.run_id ?? null,
    target_symbol: detail.target_symbol,
    target_mode: detail.target_mode,
    source_tag: detail.source_tag,
    run_date_pt: detail.run_date_pt,
    lockbox_date: detail.lockbox_date,
    is_firewall_note: `Discovery only: trade_date < ${detail.lockbox_date}`,
    checks: checksWithDiff,
    top_features: detail.features.slice(0, 25),
  };

  const b64 = Buffer.from(JSON.stringify(handoff), "utf-8").toString("base64");
  const jupyterSnippet = [
    "import base64, json, sqlite3",
    "from pathlib import Path",
    "",
    `HANDOFF = json.loads(base64.b64decode("${b64}").decode("utf-8"))`,
    'ROOT = Path.home() / "quant-trading"',
    'DB_PATH = ROOT / "data" / "pattern_scan_runs.db"',
    "",
    "with sqlite3.connect(f'file:{DB_PATH}?mode=ro', uri=True) as conn:",
    "    conn.row_factory = sqlite3.Row",
    "    run_row = dict(conn.execute('SELECT * FROM scan_runs WHERE run_id = ?', (HANDOFF['run_id'],)).fetchone())",
    "print('Loaded run:', run_row['run_id'], '| Lockbox:', HANDOFF['lockbox_date'])",
  ].join("\n");

  return NextResponse.json({ handoff, jupyter_snippet: jupyterSnippet });
}
