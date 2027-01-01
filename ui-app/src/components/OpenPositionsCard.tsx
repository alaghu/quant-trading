"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export interface OpenPositionRow {
  account: string;
  symbol: string;
  qty: number;
  avg: number;
  mark: number;
  mktVal: number;
  unrealizedPl: number;
  unrealizedPlPct: number;
  stateSync: "SYNCED" | "DRIFT" | "UNTRACKED";
  riskPerShare?: number | null;
  stopPrice?: number | null;
  targetR?: number;
  syntheticSeed?: boolean;
}

function resolveRiskPerShare(row: OpenPositionRow): number | null {
  if (typeof row.riskPerShare === "number" && Number.isFinite(row.riskPerShare) && row.riskPerShare > 0) {
    return row.riskPerShare;
  }
  if (
    typeof row.stopPrice === "number" &&
    Number.isFinite(row.stopPrice) &&
    row.avg > 0 &&
    row.avg > row.stopPrice
  ) {
    return row.avg - row.stopPrice;
  }
  return null;
}

function formatSignedR(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(2)}R`;
}

export function OpenPositionsCard({
  rows,
  initialUpdatedAt,
}: {
  rows: OpenPositionRow[];
  initialUpdatedAt?: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [lastRefreshed, setLastRefreshed] = useState(
    initialUpdatedAt ?? new Date().toLocaleTimeString()
  );

  const handleRefresh = () => {
    startTransition(() => {
      router.refresh();
      setLastRefreshed(new Date().toLocaleTimeString());
    });
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-950/90 p-5 text-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Open Positions (Read-Only)
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Broker snapshot cross-checked against local state.json · No order actions · Updated {lastRefreshed}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isPending}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1 font-mono text-xs text-slate-200 transition hover:border-sky-500/60 hover:text-sky-300 disabled:opacity-50"
          >
            <span className={isPending ? "animate-spin" : ""}>↻</span>
            {isPending ? "Refreshing..." : "Refresh"}
          </button>
          <span className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-xs text-slate-300">
            ALPACA-RO
          </span>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-left font-mono text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              <th className="py-2.5 pr-4 font-medium">Account</th>
              <th className="py-2.5 pr-4 font-medium">Symbol</th>
              <th className="py-2.5 pr-4 font-medium">Qty</th>
              <th className="py-2.5 pr-4 font-medium">Avg</th>
              <th className="py-2.5 pr-4 font-medium">Mark</th>
              <th className="py-2.5 pr-4 font-medium">Mkt Val</th>
              <th className="py-2.5 pr-4 font-medium">Unrealized P&amp;L</th>
              <th className="py-2.5 pr-4 font-medium">Target R</th>
              <th className="py-2.5 pr-4 font-medium">Current R</th>
              <th className="py-2.5 font-medium">State Sync</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const targetR = r.targetR ?? 3.0;
              const currentR =
                r.riskPerShare && r.riskPerShare > 0
                  ? (r.mark - r.avg) / r.riskPerShare
                  : null;

              const plColor =
                r.unrealizedPl >= 0 ? "text-emerald-400" : "text-rose-400";
              const rColor =
                currentR === null
                  ? "text-slate-500"
                  : currentR >= 0
                    ? "text-emerald-400"
                    : "text-rose-400";

              return (
                <tr
                  key={`${r.account}-${r.symbol}`}
                  className="border-b border-slate-800/70 last:border-b-0"
                >
                  <td className="py-3 pr-4 text-slate-300">{r.account}</td>
                  <td className="py-3 pr-4 text-sky-400">
                    {r.symbol}
                    {r.syntheticSeed && (
                      <span
                        title="Excluded from strategy performance metrics"
                        className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300"
                      >
                        SEED
                      </span>
                    )}
                  </td>
                  <td className="py-3 pr-4 text-slate-200">{r.qty}</td>
                  <td className="py-3 pr-4 text-slate-200">{r.avg.toFixed(2)}</td>
                  <td className="py-3 pr-4 text-slate-200">{r.mark.toFixed(2)}</td>
                  <td className="py-3 pr-4 text-slate-200">{r.mktVal.toFixed(2)}</td>
                  <td className={`py-3 pr-4 ${plColor}`}>
                    {r.unrealizedPl >= 0 ? "+" : ""}
                    {r.unrealizedPl.toFixed(2)} ({r.unrealizedPlPct >= 0 ? "+" : ""}
                    {r.unrealizedPlPct.toFixed(2)}%)
                  </td>
                  <td className="py-3 pr-4 text-slate-300">
                    {formatSignedR(targetR)}
                  </td>
                  <td className={`py-3 pr-4 font-semibold ${rColor}`}>
                    {formatSignedR(currentR)}
                  </td>
                  <td className="py-3">
                    <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                      {r.stateSync}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
