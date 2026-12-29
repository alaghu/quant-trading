export interface RegimeTimingData {
  baselineLabel: string;
  bullMeanDays: number;
  bullIqr: string;
  bullStreakDays: number;
  bearMeanDays: number;
  bearIqr: string;
  bearStreakDays: number;
  v2GapLabel: string;
  v2GapRatioPct: number;
  liveEntryStatus: string;
  allSessionsGapText: string;
  v3EstGapText: string;
  holdDurationText: string;
  orbWindowLabel: string;
  orbMarkerPct: number;
}

const DEFAULT_DATA: RegimeTimingData = {
  baselineLabel: "2024–2025 IS BASELINE",
  bullMeanDays: 10.86,
  bullIqr: "2–12d",
  bullStreakDays: 1,
  bearMeanDays: 6.45,
  bearIqr: "1–6d",
  bearStreakDays: 0,
  v2GapLabel: "ORB v2 Gap (BULL days): Mean 1.34d · Med 1.0d · IQR 1–1d",
  v2GapRatioPct: 62,
  liveEntryStatus: "No live entry logged yet",
  allSessionsGapText:
    "ALL sessions gap: Mean 2.20d (Med 1.0d, P90 3d) · Avg 3.99 trades/active day · Next 3 Bull-day hit rate: 97%",
  v3EstGapText:
    "Est. ORB v3 avg Bull gap: ~1.9d (~35.3% pass rate) · No live v3 fill yet",
  holdDurationText: "All trades: Mean 1.7d · Med 0.0d (IQR 0–1d)",
  orbWindowLabel: "INTRADAY ORB WINDOW (09:35–10:30 ET)",
  orbMarkerPct: 24,
};

function pctOfMean(streak: number, mean: number): number {
  if (mean <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((streak / mean) * 100)));
}

export function RegimeTimingCard({
  data = DEFAULT_DATA,
}: {
  data?: RegimeTimingData;
}) {
  const bullPct = pctOfMean(data.bullStreakDays, data.bullMeanDays);
  const bearPct = pctOfMean(data.bearStreakDays, data.bearMeanDays);

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-950/90 p-5 text-slate-100 shadow-sm">
      <div className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
        Regime Duration &amp; ORB Trade Timing ({data.baselineLabel})
      </div>

      <div className="mt-4 space-y-3 border-b border-slate-800/80 pb-4">
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <div>
              <span className="font-semibold text-emerald-400">Bull Regime:</span>{" "}
              <span className="text-slate-200">
                Mean <strong>{data.bullMeanDays.toFixed(2)}d</strong> (IQR {data.bullIqr})
              </span>
              <span className="mx-2 text-slate-600">|</span>
              <span className="text-slate-200">
                Streak <strong>{data.bullStreakDays}d</strong> ({bullPct}% of Mean)
              </span>
            </div>
          </div>
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all"
              style={{ width: `${bullPct}%` }}
            />
          </div>
        </div>

        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <div>
              <span className="font-semibold text-rose-400">Bear Regime:</span>{" "}
              <span className="text-slate-200">
                Mean <strong>{data.bearMeanDays.toFixed(2)}d</strong> (IQR {data.bearIqr})
              </span>
              <span className="mx-2 text-slate-600">|</span>
              <span className="text-slate-200">
                Streak <strong>{data.bearStreakDays}d</strong> ({bearPct}% of Mean)
              </span>
            </div>
          </div>
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800/90">
            <div
              className="h-full rounded-full bg-rose-500 transition-all"
              style={{ width: `${bearPct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-2 border-b border-slate-800/80 pb-4">
        <div className="font-mono text-[11px] uppercase tracking-wider text-sky-400">
          Next-Trade Window &amp; Gap Between Active Entry Days
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <div className="text-slate-100">{data.v2GapLabel}</div>
          <div className="text-xs font-medium text-slate-400">{data.liveEntryStatus}</div>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800/90">
          <div
            className="h-full rounded-full bg-slate-500"
            style={{ width: `${Math.max(0, Math.min(100, data.v2GapRatioPct))}%` }}
          />
        </div>

        <p className="text-xs text-slate-400">{data.allSessionsGapText}</p>
        <p className="text-xs text-slate-400">{data.v3EstGapText}</p>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-purple-400">
            Trade Hold Duration (Trading Days)
          </div>
          <p className="mt-1.5 text-sm text-slate-200">{data.holdDurationText}</p>
        </div>

        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-amber-400">
            {data.orbWindowLabel}
          </div>
          <div className="relative mt-2 h-2 w-full overflow-visible rounded-full bg-slate-800/90">
            <div
              className="h-full rounded-full bg-amber-500"
              style={{ width: `${Math.max(0, Math.min(100, data.orbMarkerPct))}%` }}
            />
            <span
              className="absolute -top-1 h-4 w-0.5 bg-slate-100"
              style={{ left: `${Math.max(0, Math.min(100, data.orbMarkerPct))}%` }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
