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
    checks: detail.checks.map((c) => ({
      pattern_code: c.pattern_code,
      pattern_name: c.pattern_name,
      gate_tier: c.gate_tier,
      m: c.m,
      bh_pass_count: c.bh_pass_count,
      decision: c.decision,
      next_spec_raw: c.next_spec_raw,
    })),
    next_queued_track: "05_01_return_decomp_dir_mag_eq_QUEUED.ipynb",
    read_only_guardrail: true,
  };

  return NextResponse.json(payload);
}
