import Link from "next/link";
import { PaperRunnerPanel } from "@/components/PaperRunnerPanel";
import { getReadOnlyPaperPositions } from "@/lib/paper-positions";
import { RegimeTimingCard } from "@/components/RegimeTimingCard";
import { getPaperMonitorTelemetry, getPaperRunnerSnapshot } from "@/lib/paper-store";

export const dynamic = "force-dynamic";

function formatEtDateHeading(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(dt);
}

function getTodayEtIso(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export default async function PaperMonitorPage() {
  const snapshot = getPaperRunnerSnapshot({ tailLimit: 50 });
  const telemetry = getPaperMonitorTelemetry(snapshot.paper_dir);
  const positions = await getReadOnlyPaperPositions();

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
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span
              className={`rounded px-2 py-0.5 font-mono text-[11px] ring-1 ${
                telemetry.regimeLabel === "NOT SCANNED TODAY"
                  ? "bg-amber-500/15 text-amber-300 ring-amber-500/40"
                  : telemetry.regimeLabel === "ERRORED TODAY"
                    ? "bg-rose-500/15 text-rose-300 ring-rose-500/40"
                    : "bg-emerald-500/15 text-emerald-300 ring-emerald-500/40"
              }`}
            >
              {telemetry.regimeLabel}
            </span>
            <span>{telemetry.scheduleNote}</span>
          </div>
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

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Open Positions (Read-Only)</h2>
            <p className="text-xs text-slate-400">
              Broker snapshot cross-checked against local state.json · No order actions
            </p>
          </div>
          <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
            {positions.degraded ? "DEGRADED / CACHE" : "ALPACA-RO"}
          </span>
        </div>
        {positions.note && (
          <p className="font-mono text-[11px] text-amber-300">{positions.note}</p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2 pr-3">Account</th>
                <th className="py-2 pr-3">Symbol</th>
                <th className="py-2 pr-3">Qty</th>
                <th className="py-2 pr-3">Avg</th>
                <th className="py-2 pr-3">Mark</th>
                <th className="py-2 pr-3">Mkt Val</th>
                <th className="py-2 pr-3">Unrealized P&amp;L</th>
                <th className="py-2">State Sync</th>
              </tr>
            </thead>
            <tbody>
              {positions.rows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-2 text-slate-400">No open positions</td>
                </tr>
              ) : (
                positions.rows.map((r) => (
                  <tr key={`${r.accountId}-${r.symbol}`} className="border-b border-slate-800/60">
                    <td className="py-1.5 pr-3 text-slate-300">{r.accountId}</td>
                    <td className="py-1.5 pr-3 text-sky-300">{r.symbol}</td>
                    <td className="py-1.5 pr-3">{r.source === "alpaca-ro" ? r.qty : "—"}</td>
                    <td className="py-1.5 pr-3">{r.source === "alpaca-ro" ? r.avgEntry.toFixed(2) : "—"}</td>
                    <td className="py-1.5 pr-3">{r.source === "alpaca-ro" ? r.currentPrice.toFixed(2) : "—"}</td>
                    <td className="py-1.5 pr-3">{r.source === "alpaca-ro" ? `${r.marketValue.toFixed(2)}` : "—"}</td>
                    <td className={`py-1.5 pr-3 ${r.unrealizedPl >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                      {r.source === "alpaca-ro"
                        ? `${r.unrealizedPl >= 0 ? "+" : ""}${r.unrealizedPl.toFixed(2)} (${r.unrealizedPlPc.toFixed(2)}%)`
                        : "—"}
                    </td>
                    <td className="py-1.5">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] ${r.syncStatus === "SYNCED" ? "bg-emerald-500/20 text-emerald-200" : "bg-amber-500/20 text-amber-200"}`}>
                        {r.syncStatus}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <RegimeTimingCard
        data={{
          baselineLabel: "2024–2025 IS BASELINE",
          bullMeanDays: 10.86,
          bullIqr: "2–12d",
          bullStreakDays: telemetry.bullStreakDays,
          bearMeanDays: 6.45,
          bearIqr: "1–6d",
          bearStreakDays: telemetry.bearStreakDays,
          v2GapLabel: telemetry.gapSummaryText,
          v2GapRatioPct: 62,
          liveEntryStatus: "No live entry logged yet",
          allSessionsGapText:
            "ALL sessions gap: Mean 2.20d (Med 1.0d, P90 3d) · Avg 3.99 trades/active day · Next 3 Bull-day hit rate: 97%",
          v3EstGapText:
            "Est. ORB v3 avg Bull gap: ~1.9d (~35.3% pass rate) · No live v3 fill yet",
          holdDurationText: telemetry.holdSummaryText,
          orbWindowLabel: "INTRADAY ORB WINDOW (09:35–10:30 ET)",
          orbMarkerPct: 24,
        }}
      />

    </main>
  );
}
