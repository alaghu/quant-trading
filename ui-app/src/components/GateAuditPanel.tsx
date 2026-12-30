import type { GateStatus, RunEnrichment } from "@/types/pattern-scan";

function badgeClasses(status: GateStatus | string): string {
  const s = String(status).toUpperCase();
  if (s === "DONE" || s === "PROCEED TO NEXT STEP") {
    return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
  }
  if (s === "REJECTED") {
    return "border-rose-500/40 bg-rose-500/10 text-rose-300";
  }
  if (s === "QUEUED") {
    return "border-sky-500/40 bg-sky-500/10 text-sky-300";
  }
  return "border-zinc-600/50 bg-zinc-800/60 text-zinc-300";
}

function fmtNum(v: number | null | undefined, digits = 4): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

export function GateBadge({ status }: { status: GateStatus | string }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${badgeClasses(
        status
      )}`}
    >
      {status}
    </span>
  );
}

export function GateAuditPanel({
  enrichment,
  lockboxDate = "2026-01-01",
}: {
  enrichment?: RunEnrichment;
  lockboxDate?: string;
}) {
  if (!enrichment) return null;

  const { gate_audit: ga, staircase_03_01: rows } = enrichment;

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            03_01 &amp; 04_01 Audit &amp; Rejection Panel
          </h2>
          <p className="text-xs text-zinc-400">
            Read-only lineage from{" "}
            <code className="text-zinc-300">data/pattern_staircase_runs/*.csv</code>{" "}
            &amp;{" "}
            <code className="text-zinc-300">data/research_trial_ledger.jsonl</code>{" "}
            (2024–2025 IS only)
          </p>
        </div>
        <span className="inline-flex items-center rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300">
          Lockbox Sealed &ge; {lockboxDate}
        </span>
      </div>

      {/* 03_01 Staircase Rollup */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-400">
            03_01 Quantile Staircase Summary
          </h3>
          <GateBadge status={ga["03_01"].status} />
        </div>

        {rows.length === 0 ? (
          <p className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-3 text-xs text-zinc-400">
            No 03_01 IS CSV rollups found under{" "}
            <code>data/pattern_staircase_runs/</code>.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-zinc-800">
            <table className="min-w-full divide-y divide-zinc-800 text-xs">
              <thead className="bg-zinc-900/80 text-zinc-400">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Symbol / Mode</th>
                  <th className="px-3 py-2 text-right font-medium">T</th>
                  <th className="px-3 py-2 text-center font-medium">bh_pass</th>
                  <th className="px-3 py-2 text-right font-medium">min_p_bh</th>
                  <th className="px-3 py-2 text-left font-medium">Top Factor</th>
                  <th className="px-3 py-2 text-right font-medium">Q5 − Q1</th>
                  <th className="px-3 py-2 text-center font-medium">strict_monotonic</th>
                  <th className="px-3 py-2 text-center font-medium">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80 bg-zinc-950 text-zinc-200">
                {rows.map((r) => (
                  <tr key={r.file_name} className="hover:bg-zinc-900/40">
                    <td className="px-3 py-2 font-mono text-zinc-100">
                      {r.symbol} <span className="text-zinc-500">/</span>{" "}
                      <span className="text-zinc-300">{r.mode}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.T ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-center font-mono">
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-200">
                        {r.bh_pass}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {fmtNum(r.min_p_bh, 4)}
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-300">
                      {r.top_factor ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {fmtNum(r.q5_minus_q1, 4)}
                    </td>
                    <td className="px-3 py-2 text-center font-mono">
                      {r.strict_monotonic ? (
                        <span className="text-emerald-300">true</span>
                      ) : (
                        <span className="text-zinc-400">false</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <GateBadge status={r.decision} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 04_01 Locked Lineage Card */}
      <div className="rounded-lg border border-rose-500/25 bg-rose-950/15 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-xs font-semibold text-rose-200">
              04_01 Lead-Lag &amp; Cointegration Lineage
            </h3>
            <p className="text-xs text-zinc-400">{ga["04_01"].note}</p>
          </div>
          <GateBadge status={ga["04_01"].status} />
        </div>
      </div>
      {/* 05_01 Locked Lineage Card */}
      <div className="mt-3 rounded-lg border border-rose-500/25 bg-rose-950/15 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-xs font-semibold text-rose-200">
              05_01 Return Decomposition (Direction vs. Magnitude)
            </h3>
            <p className="font-mono text-[11px] text-zinc-400">
              0/10 BH-FDR | 2024-01-02..2025-12-31 IS | top_raw=UUP_mag (p=0.01183, p_bh=0.11831) | next=06_01_hmm_entropy_regimes_eq_QUEUED.ipynb
            </p>
          </div>
          <GateBadge status="REJECTED" />
        </div>
      </div>
    </section>
  );
}
