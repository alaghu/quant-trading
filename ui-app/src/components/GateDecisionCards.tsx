import type { GateStatus, RunEnrichment } from "@/types/pattern-scan";

function statusPill(status: GateStatus | string) {
  const s = String(status).toUpperCase();
  if (s === "DONE" || s === "PROCEED TO NEXT STEP") {
    return "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40";
  }
  if (s === "QUEUED") {
    return "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/40";
  }
  return "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40";
}

function fmt(v: number | null | undefined, digits = 4) {
  return v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(digits);
}

export function GateDecisionCards({
  enrichment,
  targetSymbol,
}: {
  enrichment?: RunEnrichment;
  targetSymbol?: string;
}) {
  if (!enrichment) return null;

  const ga = enrichment.gate_audit;
  const rows = enrichment.staircase_03_01 ?? [];
  const primary03 =
    rows.find((r) => targetSymbol && r.symbol.toUpperCase() === targetSymbol.toUpperCase()) ??
    rows[0];

  const c03Status = ga["03_01"].status;
  const c04Status = ga["04_01"].status;

  return (
    <section className="grid gap-3 md:grid-cols-2">
      {/* 03_01 Card */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-mono text-xs text-slate-400">
            Gate: STRATEGY_GATE | m={primary03?.total_factors ?? 4} | bh_pass=
            {primary03?.bh_pass ?? "0/4"}
          </div>
          <span
            className={`rounded px-2.5 py-1 font-mono text-xs font-semibold uppercase ${statusPill(
              c03Status
            )}`}
          >
            DECISION: {c03Status}
          </span>
        </div>

        <div className="mt-2 text-sm font-medium text-slate-100">
          03_01 - Quantile Staircase &amp; Breadth Orthogonality
        </div>

        <div className="mt-3 rounded bg-slate-950/90 p-2.5 font-mono text-xs text-slate-300">
          <div>
            <span className="text-sky-400">Next:</span>{" "}
            {primary03
              ? `${primary03.symbol}:${primary03.mode} · qcut=5 · block_boot=2000 · top=${primary03.top_factor ?? "—"}`
              : ga["03_01"].note}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
            <span>T={primary03?.T ?? "—"}</span>
            <span>min_p_bh={fmt(primary03?.min_p_bh, 5)}</span>
            <span>Q5-Q1={fmt(primary03?.q5_minus_q1, 5)}</span>
            <span>mono={String(primary03?.strict_monotonic ?? false)}</span>
            <span>src={ga["03_01"].source}</span>
          </div>
        </div>
      </div>

      {/* 04_01 Card */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-mono text-xs text-slate-400">
            Gate: STRATEGY_GATE | m=4 | bh_pass=0/4
          </div>
          <span
            className={`rounded px-2.5 py-1 font-mono text-xs font-semibold uppercase ${statusPill(
              c04Status
            )}`}
          >
            DECISION: {c04Status}
          </span>
        </div>

        <div className="mt-2 text-sm font-medium text-slate-100">
          04_01 - Lead-Lag &amp; Cointegration (Crypto/Cross-Asset)
        </div>

        <div className="mt-3 rounded bg-slate-950/90 p-2.5 font-mono text-xs text-slate-300">
          <div>
            <span className="text-sky-400">Next:</span> Locked REJECTED in ledger ·
            Queued: 05_01_return_decomp_dir_mag_eq_QUEUED.ipynb
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
            <span>window=2024–2025 IS</span>
            <span>src={ga["04_01"].source}</span>
            <span>{ga["04_01"].note}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
