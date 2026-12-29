import Link from "next/link";
import { PaperRunnerPanel } from "@/components/PaperRunnerPanel";
import { getPaperMonitorTelemetry, getPaperRunnerSnapshot } from "@/lib/paper-store";

export const dynamic = "force-dynamic";

export default function PaperMonitorPage() {
  const snapshot = getPaperRunnerSnapshot({ tailLimit: 50 });
  const telemetry = getPaperMonitorTelemetry(snapshot.paper_dir);

  return (
    <main className="mx-auto max-w-7xl space-y-6 p-6 text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold">Qullamaggie ORB v2 vs. v3 — Live Paper Monitor</h1>
            <span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-xs text-amber-300 ring-1 ring-amber-500/40">
              READ-ONLY · PAPER
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Isolated from 2024–2025 IS discovery (&lt; 2026-01-01) · Source: {snapshot.paper_dir}
          </p>
        </div>
        <nav className="flex items-center gap-3 text-xs font-mono">
          <Link href="/" className="rounded border border-slate-700 px-3 py-1.5 text-slate-200 hover:bg-slate-800">
            Scan Runs
          </Link>
          <Link href="/paper" className="rounded bg-sky-500/20 px-3 py-1.5 text-sky-300 ring-1 ring-sky-500/40">
            Paper Monitor
          </Link>
        </nav>
      </header>

      <section className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-4">
          <div className="font-mono text-[11px] uppercase text-slate-400">Daily Check Date (ET)</div>
          <div className="mt-1 text-lg font-semibold">{telemetry.checkDateLabel}</div>
          <p className="mt-2 text-xs text-slate-400">
            QQQ Regime: <span className="text-emerald-300">{telemetry.regimeLabel}</span> · {telemetry.scheduleNote}
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {telemetry.watchlist.map((sym) => (
              <span key={sym} className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                {sym}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-4">
          <div className="font-mono text-[11px] uppercase text-slate-400">New Strategy Entries Today</div>
          <div className="mt-1 text-2xl font-semibold">0 New Entries</div>
          <p className="mt-2 font-mono text-xs text-slate-400">{telemetry.entriesTodayText}</p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-4">
          <div className="font-mono text-[11px] uppercase text-slate-400">Broker Orders Created Today</div>
          <div className="mt-1 text-2xl font-semibold">0 Orders Created</div>
          <p className="mt-2 font-mono text-xs text-slate-400">{telemetry.ordersTodayText}</p>
        </div>
      </section>

      <PaperRunnerPanel namespaces={snapshot.namespaces} />

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4 space-y-3">
          <h2 className="font-mono text-xs uppercase text-slate-300">Regime Duration &amp; Recent Sessions</h2>
          <div className="flex flex-wrap gap-2">
            {telemetry.recentRegimes.map((r) => (
              <span
                key={`${r.date}-${r.tag}`}
                className={`rounded px-2 py-1 font-mono text-xs ${
                  r.regime === "BULL"
                    ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40"
                    : "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40"
                }`}
              >
                {r.date}: {r.regime} ({r.tag})
              </span>
            ))}
          </div>
          <p className="font-mono text-xs text-slate-400">{telemetry.regimeSummaryText}</p>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-4 space-y-2">
          <h2 className="font-mono text-xs uppercase text-slate-300">Cadence, Hold Duration &amp; ORB Window</h2>
          <p className="text-xs text-slate-300">{telemetry.gapSummaryText}</p>
          <p className="text-xs text-slate-300">{telemetry.holdSummaryText}</p>
          <p className="font-mono text-xs text-amber-300">{telemetry.orbWindowText}</p>
        </div>
      </section>
    </main>
  );
}
