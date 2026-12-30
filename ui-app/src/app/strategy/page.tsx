import Link from "next/link";
import { getRunDetail, listRuns } from "@/lib/scan-store";
import { GateDecisionCards } from "@/components/GateDecisionCards";
import { GateAuditPanel } from "@/components/GateAuditPanel";

export const dynamic = "force-dynamic";

export default function StrategyPage() {
  const { runs, source } = listRuns({ limit: 10 });
  const latest = runs[0];
  const lockboxDate = latest?.lockbox_date ?? "2026-01-01";
  const detail = latest ? getRunDetail(latest.run_id).detail : null;

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6 text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-xs text-amber-300">
            STG · 02_stg_* STRATEGY GATE &amp; LOCKBOX ({source})
          </div>
          <h1 className="text-xl font-semibold">
            Budgeted Hypotheses (&lt; {lockboxDate} Sealed)
          </h1>
        </div>
        <div className="flex items-center gap-3 font-mono text-xs">
          <Link href="/cdx" className="text-sky-400 hover:underline">
            CDX Runs
          </Link>
          {latest && (
            <Link href={`/runs/${latest.run_id}`} className="text-emerald-300 hover:underline">
              Latest Run Detail
            </Link>
          )}
        </div>
      </header>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-300">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            Active IS Firewall:{" "}
            <strong className="font-mono text-emerald-300">&lt; {lockboxDate}</strong>
          </span>
          <span className="font-mono text-xs text-slate-400">
            Baseline Run: {latest?.run_id ?? "none"}
          </span>
        </div>
      </section>

      {latest && (
        <GateDecisionCards
          enrichment={latest.enrichment}
          targetSymbol={latest.target_symbol}
        />
      )}

      {detail && (
        <GateAuditPanel
          enrichment={detail.enrichment}
          lockboxDate={detail.lockbox_date}
        />
      )}
    </main>
  );
}
