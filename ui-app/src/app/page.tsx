import { RunBranchTrigger } from "@/components/RunBranchTrigger";
import { CdxReferencePanel } from "@/components/CdxReferencePanel";
import { GateDecisionCards } from "@/components/GateDecisionCards";
import { GateBadge } from "@/components/GateAuditPanel";
import Link from "next/link";
import { DecisionHeader } from "@/components/DecisionHeader";
import { AttributionTable } from "@/components/AttributionTable";
import { PaperRunnerPanel } from "@/components/PaperRunnerPanel";
import { getPaperRunnerSnapshot } from "@/lib/paper-store";
import { getRunDetail, listRuns } from "@/lib/scan-store";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const { source, runs } = listRuns({
    run_date_pt: params.run_date_pt,
    source_tag: params.source_tag,
    target_symbol: params.target_symbol,
    decision: params.decision,
    limit: 50,
  });

  const latestId = params.runId ?? runs[0]?.run_id;
  const detail = latestId ? getRunDetail(latestId).detail : null;
  const paper = getPaperRunnerSnapshot({ tailLimit: 25 });

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Quant Trading UI — Scan &amp; Paper</h1>
        <Link href="/paper" className="rounded border border-slate-700 px-3 py-1.5 font-mono text-xs text-sky-300 hover:bg-slate-800">Paper Monitor</Link>
          <p className="text-xs text-slate-400">
            Scan source: <span className="font-mono text-slate-300">{source}</span> · 2024–2025 IS only (2026+ sealed)
          </p>
        </div>

        <form className="flex flex-wrap items-center gap-2 text-xs" method="GET">
          <input
            name="run_date_pt"
            defaultValue={params.run_date_pt ?? ""}
            placeholder="YYYY-MM-DD (PT)"
            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5"
          />
          <select
            name="source_tag"
            defaultValue={params.source_tag ?? ""}
            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5"
          >
            <option value="">All sources</option>
            <option value="manual">manual</option>
            <option value="cron">cron</option>
          </select>
          <input
            name="target_symbol"
            defaultValue={params.target_symbol ?? ""}
            placeholder="Symbol (QQQ)"
            className="w-24 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5"
          />
          <button type="submit" className="rounded bg-sky-500 px-3 py-1.5 font-semibold text-slate-950">
            Filter
          </button>
        </form>
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
  <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300 ring-1 ring-emerald-500/40">01_01 DONE (m=0)</span>
  <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300 ring-1 ring-emerald-500/40">02_01 DONE</span>
  <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300 ring-1 ring-rose-500/40">03_01 REJECTED</span>
  <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300 ring-1 ring-rose-500/40">04_01 REJECTED</span>
</div>
      </header>

      {detail && (
        <DecisionHeader
          checks={detail.checks}
          lockboxDate={detail.lockbox_date}
          elapsedSec={detail.elapsed_sec}
        />
      )}

      {runs[0]?.enrichment && (
        <GateDecisionCards
          enrichment={runs[0].enrichment}
          targetSymbol={runs[0].target_symbol}
        />
      )}

      
      <CdxReferencePanel lockboxDate="2026-01-01" />
      <section className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-4 py-2.5 font-mono text-xs text-slate-300">
        <div className="flex flex-wrap items-center gap-3">
          <span>Memory: <strong className="text-sky-300">IS/OOS Rollup</strong></span>
          <span>Twin Flag: <strong className="text-amber-300">|r| &ge; 0.70</strong></span>
          <span>Hard Twin: <strong className="text-rose-300">0.85</strong></span>
        </div>
        <span className="text-slate-400">Registry: data/rejected_registry.json (v1.1)</span>
      </section>
<section className="rounded-lg border border-slate-800 bg-slate-900/60 p-4">
        <h2 className="mb-3 text-base font-semibold">Run &amp; Decision Feed</h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="px-2.5 py-2">Date (PT)</th>
                <th className="px-2.5 py-2">Source</th>
                <th className="px-2.5 py-2">Target</th>
                <th className="px-2.5 py-2">Mode</th>
                <th className="px-2.5 py-2">01_01</th>
                <th className="px-2.5 py-2">02_01</th>
              <th className="px-2.5 py-2">03_01</th>
              <th className="px-2.5 py-2">04_01</th>
                <th className="px-2.5 py-2">Detail / Handoff</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => {
                const c01 = r.checks.find((c) => c.pattern_code === "01_01");
                const c02 = r.checks.find((c) => c.pattern_code === "02_01");
          const g03 = r.enrichment?.gate_audit?.["03_01"]?.status ?? "REJECTED";
          const g04 = r.enrichment?.gate_audit?.["04_01"]?.status ?? "REJECTED";
                return (
                  <tr key={r.run_id} className="border-b border-slate-800/60">
                    <td className="px-2.5 py-2 font-mono">{r.run_date_pt}</td>
                    <td className="px-2.5 py-2 font-mono">{r.source_tag}</td>
                    <td className="px-2.5 py-2 font-mono font-semibold">{r.target_symbol}</td>
                    <td className="px-2.5 py-2 font-mono">{r.target_mode}</td>
                    <td className="px-2.5 py-2">{c01?.decision ?? "—"}</td>
                    <td className="px-2.5 py-2">{c02?.decision ?? "—"}</td>
                    <td className="px-2.5 py-2"><GateBadge status={g03} /></td>
              <td className="px-2.5 py-2"><GateBadge status={g04} /></td>
              <td className="space-x-3 px-2.5 py-2 font-mono">
                      <Link href={`/runs/${r.run_id}`} className="text-sky-400 hover:underline">
                        Inspect
                      </Link>
                      <a href={`/api/handoff/${r.run_id}`} className="text-emerald-400 hover:underline">
                        JSON Handoff
                      </a>
                      <RunBranchTrigger runId={runs[0]?.run_id ?? "20261228T223420Z_QQQ_next_day_abs_ret_536e42"} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {detail && <AttributionTable features={detail.features} />}
      <PaperRunnerPanel namespaces={paper.namespaces} />
    </main>
  );
}
