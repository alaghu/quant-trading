import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { OpenPositionsCard, type OpenPositionRow } from "@/components/OpenPositionsCard";
import { PaperRunnerPanel } from "@/components/PaperRunnerPanel";
import { RegimeTimingCard } from "@/components/RegimeTimingCard";
import { getReadOnlyPaperPositions } from "@/lib/paper-positions";
import { getPaperMonitorTelemetry, getPaperRunnerSnapshot } from "@/lib/paper-store";

export const dynamic = "force-dynamic";

function readRiskPerShareByAccountSymbol(paperDir: string): Record<string, number> {
  const map: Record<string, number> = {};
  const candidates = [
    path.join(paperDir, "qullamaggie_orb_v2", "state.json"),
    path.join(paperDir, "qullamaggie_orb_v3", "state.json"),
    path.join(paperDir, "paper", "qullamaggie_orb_v2", "state.json"),
    path.join(paperDir, "paper", "qullamaggie_orb_v3", "state.json"),
  ];
  const visit = (node: unknown, accountHint = "") => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, accountHint);
      return;
    }
    const obj = node as Record<string, unknown>;
    const acct = String(obj.account ?? obj.account_id ?? accountHint ?? "");
    const sym = String(obj.symbol ?? "");
    const risk = Number(obj.risk_per_share ?? obj.riskPerShare ?? NaN);
    if (sym && Number.isFinite(risk) && risk > 0) {
      if (acct) map[`${acct}:${sym}`] = risk;
      map[sym] = risk;
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k.includes(":") && Number.isFinite(Number((v as any)?.risk_per_share ?? (v as any)?.riskPerShare ?? NaN))) {
        const r = Number((v as any).risk_per_share ?? (v as any).riskPerShare);
        if (r > 0) map[k] = r;
      } else if (typeof v === "object" && v !== null) {
        visit(v, acct);
      }
    }
  };
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      visit(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch {}
  }
  return map;
}

export default async function PaperMonitorPage() {
  const positions = await getReadOnlyPaperPositions();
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
      {(() => {
        const riskByAccountSymbol = readRiskPerShareByAccountSymbol(snapshot.paper_dir);
        const positionRows: OpenPositionRow[] = (positions?.rows ?? []).map((row: any) => {
          const account =
            row.account ??
            row.accountId ??
            row.account_id ??
            row.runnerAccount ??
            row.source ??
            "";
          const symbol = String(row.symbol ?? "");
          const avg = Number(row.avg ?? row.avgEntry ?? row.avg_entry_price ?? 0);
          const mark = Number(row.mark ?? row.currentPrice ?? row.current_price ?? 0);
          const mktVal = Number(row.mktVal ?? row.marketValue ?? row.market_value ?? 0);
          const unrealizedPl = Number(row.unrealizedPl ?? row.unrealized_pl ?? 0);
          const rawPct = row.unrealizedPlPct ?? row.unrealizedPlPc ?? row.unrealized_plpc ?? 0;
          const pct =
            row.unrealizedPlPct !== undefined
              ? Number(row.unrealizedPlPct)
              : Number(rawPct) * (Math.abs(Number(rawPct)) <= 1 && row.unrealized_plpc !== undefined ? 100 : 1);
          return {
            account,
            symbol,
            qty: Number(row.qty ?? 0),
            avg,
            mark,
            mktVal,
            unrealizedPl,
            unrealizedPlPct: pct,
            stateSync: row.stateSync ?? row.syncStatus ?? "SYNCED",
            riskPerShare: row.riskPerShare ?? row.risk_per_share ?? riskByAccountSymbol[`${account}:${symbol}`] ?? riskByAccountSymbol[symbol] ?? null,
            targetR: 3.0,
            syntheticSeed: Boolean(row.syntheticSeed ?? row.synthetic_seed),
          };
        });
        return <OpenPositionsCard rows={positionRows} initialUpdatedAt={undefined} />;
      })()}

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
