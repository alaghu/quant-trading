import Link from "next/link";
import { listRuns } from "@/lib/scan-store";
import { CdxReferencePanel } from "@/components/CdxReferencePanel";
import { RunBranchTrigger } from "@/components/RunBranchTrigger";

export const dynamic = "force-dynamic";

export default function CdxPage() {
  const { runs, source } = listRuns({ limit: 12 });
  const latest = runs[0];
  const lockboxDate = latest?.lockbox_date ?? "2026-01-01";
  const cdxRuns = runs.filter((r) =>
    r.checks.some((c) => c.pattern_code === "01_01" || c.pattern_code === "02_01")
  );
  const displayRuns = cdxRuns.length > 0 ? cdxRuns : runs;

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6 text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-xs text-sky-400">
            CDX · 01_cdx_* DISCOVERY &amp; STRUCTURE ({source})
          </div>
          <h1 className="text-xl font-semibold">CDX Run Cards &amp; Branch Controls</h1>
          <p className="mt-1 text-xs text-slate-400">
            Read-only 2024–2025 IS discovery runs · Lockbox sealed &lt; {lockboxDate}
          </p>
        </div>
        {latest && <RunBranchTrigger runId={latest.run_id} label="Branch Latest Lens" />}
      </header>

      <CdxReferencePanel defaultOpen lockboxDate={lockboxDate} />

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">01_cdx_* Run Cards</h2>
          <span className="font-mono text-xs text-slate-400">{displayRuns.length} runs</span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {displayRuns.map((run) => {
            const c01 = run.checks.find((c) => c.pattern_code === "01_01");
            const c02 = run.checks.find((c) => c.pattern_code === "02_01");
            return (
              <article
                key={run.run_id}
                className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-xs text-sky-300">
                      {run.target_symbol} · {run.target_mode}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-slate-400 break-all">
                      {run.run_id}
                    </div>
                  </div>
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                    {run.source_tag}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                  <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-300">
                    01_01: {c01?.decision ?? "—"}
                  </span>
                  <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-300">
                    02_01: {c02?.decision ?? "—"}
                  </span>
                  <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-400">
                    {run.run_date_pt || "—"} · {run.elapsed_sec !== null ? `${run.elapsed_sec.toFixed(2)}s` : "—"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <Link
                    href={`/runs/${run.run_id}`}
                    className="font-mono text-sky-400 hover:underline"
                  >
                    Inspect Run →
                  </Link>
                  <RunBranchTrigger runId={run.run_id} label="Branch / Handoff" />
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
