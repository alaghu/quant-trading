import { NextResponse } from "next/server";
import { getRunDetail } from "@/lib/scan-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  context: { params: Promise<{ runId: string }> }
) {
  const { runId } = await context.params;
  const { source, detail } = getRunDetail(runId);

  if (!detail) {
    return NextResponse.json(
      { error: "Run not found", run_id: runId, source },
      { status: 404 }
    );
  }

  const gates01to04 = detail.enrichment?.gate_audit ?? null;
  const staircase0301 = detail.enrichment?.staircase_03_01 ?? [];

  const dbChecks = detail.checks.map((c) => ({
    pattern_code: c.pattern_code,
    pattern_name: c.pattern_name,
    gate_tier: c.gate_tier,
    m: c.m,
    bh_pass_count: c.bh_pass_count,
    decision: c.decision,
    source: "scan_checks",
    next_spec_raw: c.next_spec_raw,
  }));

  const presentCodes = new Set(dbChecks.map((c) => c.pattern_code));
  const syntheticChecks = [];

  if (gates01to04) {
    if (!presentCodes.has("03_01")) {
      syntheticChecks.push({
        pattern_code: "03_01",
        pattern_name: "03_01 - Quantile Staircase & Breadth Orthogonality",
        gate_tier: "STRATEGY",
        m: staircase0301[0]?.total_factors ?? 4,
        bh_pass_count: staircase0301[0]?.bh_pass_count ?? 0,
        decision: gates01to04["03_01"].status,
        source: gates01to04["03_01"].source,
        next_spec_raw: gates01to04["03_01"].note,
      });
    }
    if (!presentCodes.has("04_01")) {
      syntheticChecks.push({
        pattern_code: "04_01",
        pattern_name: "04_01 - Lead-Lag & Cointegration (Crypto/Cross-Asset)",
        gate_tier: "STRATEGY",
        m: 4,
        bh_pass_count: 0,
        decision: gates01to04["04_01"].status,
        source: gates01to04["04_01"].source,
        next_spec_raw: gates01to04["04_01"].note,
      });
    }
  }

  const payload = {
    schema_version: "1.1",
    generated_at_utc: new Date().toISOString(),
    source,
    run_id: detail.run_id,
    run_date_pt: detail.run_date_pt,
    target_symbol: detail.target_symbol,
    target_mode: detail.target_mode,
    lockbox: {
      cutoff: detail.lockbox_date || "2026-01-01",
      in_sample_window: "2024-01-02 to 2025-12-31",
      sealed: true,
    },
    gates_01_to_04: gates01to04,
    staircase_03_01_summary: staircase0301,
    checks: [...dbChecks, ...syntheticChecks],
    next_queued_track: "06_01_hmm_entropy_regimes_eq_QUEUED.ipynb",
    rejected_05_01: {
      status: "REJECTED",
      bh_pass: "0/10",
      window: "2024-01-02..2025-12-31",
      top_raw: "UUP_mag(p=0.01183,p_bh=0.11831)",
      file: "01_cdx_02_screen_020_return_decomp_dir_mag_eq_REJECTED.ipynb",
    },
    read_only_guardrail: true,
  };

  return NextResponse.json(payload);
}
