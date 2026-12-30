import Link from "next/link";
import { listRuns } from "@/lib/scan-store";
import { CdxReferencePanel } from "@/components/CdxReferencePanel";
import { RunBranchTrigger } from "@/components/RunBranchTrigger";

export const dynamic = "force-dynamic";

function formatCheckPill(
  code: "01_01" | "02_01",
  decision?: string | null,
  gateTier?: string | null,
  patternName?: string | null
) {
  const tierRaw = (gateTier ?? "").toUpperCase();
  const defaultGate = code === "01_01" ? "Structure" : "Screen";
  const gate =
    tierRaw === "STRUCTURE"
      ? "Structure"
      : tierRaw === "SCREEN"
        ? "Screen"
        : tierRaw === "STRATEGY" || tierRaw === "STRATEGY_GATE"
          ? "Strategy"
          : defaultGate;

  const codeNum = code === "01_01" ? "010" : "020";
  const method =
    code === "01_01"
      ? "SVD"
      : (patternName ?? "").toLowerCase().includes("hmm")
        ? "Causal HMM"
        : "MI & Lasso";

  const normalized = (decision ?? "").toLowerCase();
  const missing = !decision;
  const status = missing
    ? "—"
    : normalized.includes("reject") || normalized.includes("fail")
      ? "Failed"
      : "Passed";

  return {
    label: `${gate}: ${codeNum} - ${method}: ${status}`,
    passed: status === "Passed",
    missing,
  };
}

export default function CdxPage() {
  const { runs, source } = listRuns({ limit: 12 });
  const latest = runs[0];
  const lockboxDate = latest?.lockbox_date ?? "2026-01-01";
  const cdxRuns = runs.filter((r) =>
    r.checks.some((c) => c.pattern_code === "01_01" || c.pattern_code === "02_01")
  );
  const displayRuns = cdxRuns.length > 0 ? cdxRuns : runs;

  return (
    <main className="mx-auto flex max-w-7xl items-start gap-4 p-6 text-slate-100">
      <CdxReferencePanel defaultOpen={false} lockboxDate={lockboxDate} />
      <div className="min-w-0 flex-1 space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-xs text-sky-400">
            CDX · Structure &amp; Screen Stages ({source})
          </div>
          <h1 className="text-xl font-semibold">CDX Run Cards &amp; Branch Controls</h1>
          <p className="mt-1 text-xs text-slate-400">
            Read-only 2024–2025 IS discovery runs · Lockbox sealed &lt; {lockboxDate}
          </p>
        </div>
        {latest && <RunBranchTrigger runId={latest.run_id} label="New CDX Discovery" defaultFresh />}
      </header>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">Run Cards</h2>
          <span className="font-mono text-xs text-slate-400">{displayRuns.length} runs</span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {displayRuns.map((run) => {
            const c01 = run.checks.find((c) => c.pattern_code === "01_01");
            const c02 = run.checks.find((c) => c.pattern_code === "02_01");
            const pill01 = formatCheckPill("01_01", c01?.decision, c01?.gate_tier, c01?.pattern_name);
            const pill02 = formatCheckPill("02_01", c02?.decision, c02?.gate_tier, c02?.pattern_name);
            const moveToStage = pill01.passed && pill02.passed;
            const lensPivot = pill01.passed && !pill02.missing && !pill02.passed;

            return (
              <article
                key={run.run_id}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-xs text-sky-300">
                        {run.target_symbol} · {run.target_mode}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-slate-400 break-all">
                        {run.run_id}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {moveToStage && (
                        <span className="whitespace-nowrap rounded border border-emerald-400/50 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-200">
                          Move to Stage
                        </span>
                      )}
                      {lensPivot && (
                        <span
                          title="Stay in CDX: log failure mode, pivot target/clock/lens, and re-run under IS firewall"
                          className="whitespace-nowrap rounded border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-200"
                        >
                          CDX: Lens Pivot
                        </span>
                      )}
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        {run.source_tag}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span
                      className={`whitespace-nowrap rounded border px-2 py-0.5 ${
                        pill01.missing
                          ? "border-slate-700 bg-slate-950 text-slate-400"
                          : pill01.passed
                            ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-300"
                            : "border-rose-500/40 bg-rose-950/60 text-rose-300"
                      }`}
                    >
                      {pill01.label}
                    </span>
                    <span
                      className={`whitespace-nowrap rounded border px-2 py-0.5 ${
                        pill02.missing
                          ? "border-slate-700 bg-slate-950 text-slate-400"
                          : pill02.passed
                            ? "border-emerald-500/40 bg-emerald-950/60 text-emerald-300"
                            : "border-rose-500/40 bg-rose-950/60 text-rose-300"
                      }`}
                    >
                      {pill02.label}
                    </span>
                    <span className="whitespace-nowrap rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-400">
                      {run.run_date_pt || "—"} ·{" "}
                      {run.elapsed_sec !== null ? `${run.elapsed_sec.toFixed(2)}s` : "—"}
                    </span>
                  </div>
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
      </div>
    </main>
  );
}
