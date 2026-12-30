"use client";

import { useState } from "react";

const CLOCK_DATA_MATRIX = [
  {
    pillar: "L2 / Microstructure",
    clock: "5m session",
    example: "Opening OFI predicting whether an ORB breakout holds vs. traps",
    pitRule: "session_auction_close_utc",
  },
  {
    pillar: "Event text (10-K / 8-K)",
    clock: "1d credit/vol",
    example: "Filing risk-factor deltas against |r_{t+5}| (magnitude) rather than direction",
    pitRule: "sec_acceptance_ts_strict",
  },
  {
    pillar: "Futures curve",
    clock: "1d macro (01_cdx_01)",
    example: "CL / GC roll yield alongside BREADTH_10D above λ₊",
    pitRule: "close_t_minus_1_roll_adj",
  },
];

export function CdxReferencePanel({
  defaultOpen = false,
  lockboxDate = "2026-01-01",
}: {
  defaultOpen?: boolean;
  lockboxDate?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<"primer" | "cdx" | "architecture">("primer");
  const [imgError, setImgError] = useState(false);

  const selectTab = (next: "primer" | "cdx" | "architecture") => {
    setImgError(false);
    setTab(next);
  };

  const diagramSrc =
    tab === "architecture" ? "/MathToMoney-Architecture.png" : "/MathToMoney-CDX.png";
  const diagramAlt =
    tab === "architecture"
      ? "Math to Money — End-to-End CDX, STG, and EXE Architecture Blueprint"
      : "CDX — Continuous Discovery Exchange Blueprint & Practical Discovery Matrix";

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-950/80 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30">
            MATH TO MONEY · CDX REF
          </span>
          <span className="text-sm font-semibold">
            10-Minute Intuition Primer &amp; Architectural Blueprints
          </span>
          <span className="font-mono text-[11px] text-emerald-300">
            IS/OOS · &lt; {lockboxDate}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {open && (
            <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => selectTab("primer")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  tab === "primer"
                    ? "bg-slate-800 text-sky-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Intuition Primer
              </button>
              <button
                type="button"
                onClick={() => selectTab("cdx")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  tab === "cdx"
                    ? "bg-slate-800 text-sky-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                CDX Blueprint
              </button>
              <button
                type="button"
                onClick={() => selectTab("architecture")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  tab === "architecture"
                    ? "bg-slate-800 text-sky-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Full Architecture
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500/50"
          >
            {open ? "Collapse" : "Open Reference"}
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-slate-800 p-4">
          {tab === "cdx" || tab === "architecture" ? (
            <div className="space-y-2">
              {!imgError ? (
                <img
                  src={diagramSrc}
                  alt={diagramAlt}
                  onError={() => setImgError(true)}
                  className="max-h-[540px] w-full rounded-lg border border-slate-800 bg-slate-900 object-contain"
                />
              ) : (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 font-mono text-xs text-amber-200">
                  Missing <code>ui-app/public{diagramSrc}</code>.
                </div>
              )}
              <p className="font-mono text-[11px] text-slate-400">
                Source: {diagramSrc} · Active manifest lockbox: {lockboxDate}
              </p>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5">
                <div className="font-mono text-xs font-semibold text-sky-300">
                  1. Marchenko-Pastur Trap (Wider ≠ Smarter)
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  On T = 492 days, <span className="font-mono text-slate-100">λ₊ = (1 + √(N/T))²</span>:{" "}
                  N=23 → 1.479, N=44 → ≈1.687, N=88 → ≈2.025. Split by clock first and let{" "}
                  <code>01_cdx_01</code> compress clans before screening.
                </p>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5">
                <div className="font-mono text-xs font-semibold text-indigo-300">
                  2. Mechanism-First, Not Indicator-First
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  Name who is forced to trade, when, and under what causal <code>pit_rule</code>{" "}
                  (e.g., auction imbalance, roll yield, SEC acceptance timestamp) before branching.
                </p>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5 md:col-span-2">
                <div className="font-mono text-xs font-semibold text-amber-300">
                  3. Forced Cross-Pollination (Clock × Data Matrix)
                </div>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        <th className="py-1.5 pr-3">Data Pillar</th>
                        <th className="py-1.5 pr-3">Clock</th>
                        <th className="py-1.5 pr-3">Orthogonal Pairing</th>
                        <th className="py-1.5">PIT Rule</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-slate-300">
                      {CLOCK_DATA_MATRIX.map((row) => (
                        <tr key={row.pillar}>
                          <td className="py-1.5 pr-3 font-medium text-slate-100">{row.pillar}</td>
                          <td className="py-1.5 pr-3 font-mono text-sky-300">{row.clock}</td>
                          <td className="py-1.5 pr-3">{row.example}</td>
                          <td className="py-1.5 font-mono text-[11px] text-slate-400">
                            {row.pitRule}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5 md:col-span-2">
                <div className="font-mono text-xs font-semibold text-emerald-300">
                  4. Rejections as Information, Not Failures
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                  A clean <code>REJECTED</code> verdict in <code>data/rejected_registry.json</code>{" "}
                  locks that exact <code>(pod, clock, mechanism, pit_rule)</code> tuple. When nothing
                  clears noise ceilings (<code>mi_ceil_95</code>, <code>lambda_plus</code>, BH-FDR),
                  emit a quiet cycle and move on.
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
