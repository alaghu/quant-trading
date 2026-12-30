import Link from "next/link";
import { listRuns } from "@/lib/scan-store";

export const dynamic = "force-dynamic";

export default function StrategyPage() {
  const { runs } = listRuns({ limit: 10 });
  const latest = runs[0];
  const lockboxDate = latest?.lockbox_date ?? "2026-01-01";

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-6 text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-xs text-amber-300">STG · STRATEGY GATE &amp; LOCKBOX</div>
          <h1 className="text-xl font-semibold">Budgeted Hypotheses (&lt; {lockboxDate} Sealed)</h1>
        </div>
      </header>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-300">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            Active IS Firewall: <strong className="font-mono text-emerald-300">&lt; {lockboxDate}</strong>
          </span>
          <Link href="/" className="font-mono text-xs text-sky-400 hover:underline">
            View Full Run &amp; Decision Feed →
          </Link>
        </div>
      </section>
    </main>
  );
}
