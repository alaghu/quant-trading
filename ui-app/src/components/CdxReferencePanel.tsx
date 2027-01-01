"use client";

import { useEffect, useState } from "react";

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

const TOC_ITEMS = [
  { id: "sec-mp", label: "1. Marchenko-Pastur Trap" },
  { id: "sec-mech", label: "2. Mechanism-First" },
  { id: "sec-matrix", label: "3. Clock × Data Matrix" },
  { id: "sec-reject", label: "4. Rejections as Info" },
] as const;

export function CdxReferencePanel({
  defaultOpen = false,
  lockboxDate = "2026-01-01",
}: {
  defaultOpen?: boolean;
  lockboxDate?: string;
}) {
  const [flyoutOpen, setFlyoutOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<"primer" | "cdx" | "architecture">("primer");
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    if (!flyoutOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFlyoutOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [flyoutOpen]);

  const selectTab = (next: "primer" | "cdx" | "architecture") => {
    setImgError(false);
    setTab(next);
    setFlyoutOpen(true);
  };

  const jumpToSection = (id: string) => {
    setTab("primer");
    setFlyoutOpen(true);
    requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  };

  const diagramSrc =
    tab === "architecture" ? "/MathToMoney-Architecture.png" : "/MathToMoney-CDX.png";
  const diagramAlt =
    tab === "architecture"
      ? "Math to Money — End-to-End CDX, STG, and EXE Architecture Blueprint"
      : "CDX — Continuous Discovery Exchange Blueprint & Practical Discovery Matrix";

  return (
    <>
      {/* Slim docked right side-menu rail */}
      <aside
        aria-label="CDX Reference Menu"
        className="sticky top-4 z-30 order-last ml-auto flex w-14 shrink-0 flex-col items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/90 py-3 text-slate-200"
      >
        <button
          type="button"
          onClick={() => setFlyoutOpen((v) => !v)}
          aria-expanded={flyoutOpen}
          className={`flex w-11 flex-col items-center gap-1 rounded-lg border px-1 py-2 font-mono text-[10px] transition ${
            flyoutOpen
              ? "border-sky-500/60 bg-sky-500/15 text-sky-300"
              : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
          }`}
        >
          <span>{flyoutOpen ? "✕" : "☰"}</span>
          <span>REF</span>
        </button>

        <div className="my-1 h-px w-8 bg-slate-800" />

        <button
          type="button"
          onClick={() => selectTab("primer")}
          className={`w-11 rounded-md px-1 py-1.5 font-mono text-[10px] transition ${
            flyoutOpen && tab === "primer"
              ? "bg-slate-800 text-sky-300"
              : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
          }`}
        >
          Primer
        </button>
        <button
          type="button"
          onClick={() => selectTab("cdx")}
          className={`w-11 rounded-md px-1 py-1.5 font-mono text-[10px] transition ${
            flyoutOpen && tab === "cdx"
              ? "bg-slate-800 text-sky-300"
              : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
          }`}
        >
          CDX
        </button>
        <button
          type="button"
          onClick={() => selectTab("architecture")}
          className={`w-11 rounded-md px-1 py-1.5 font-mono text-[10px] transition ${
            flyoutOpen && tab === "architecture"
              ? "bg-slate-800 text-sky-300"
              : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
          }`}
        >
          Arch
        </button>

        <div className="mt-auto pt-2 text-center font-mono text-[9px] leading-tight text-emerald-400/90">
          &lt;
          <br />
          {lockboxDate.slice(0, 4)}
        </div>
      </aside>

      {/* Overlay backdrop + fly-out contents drawer */}
      {flyoutOpen && (
        <div className="fixed inset-0 z-40 flex">
          <button
            type="button"
            aria-label="Close reference fly-out"
            onClick={() => setFlyoutOpen(false)}
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-[2px]"
          />

          <div
            role="dialog"
            aria-label="CDX Reference Contents"
            className="relative z-50 ml-16 flex h-full w-full max-w-4xl flex-col border-r border-slate-800 bg-slate-950 text-slate-100 shadow-2xl"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300 ring-1 ring-sky-500/30">
                  MATH TO MONEY · CDX REF
                </span>
                <span className="text-sm font-semibold">
                  10-Minute Intuition Primer &amp; Blueprints
                </span>
                <span className="font-mono text-[11px] text-emerald-300">
                  &lt; {lockboxDate}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-xs">
                  {(
                    [
                      ["primer", "Intuition Primer"],
                      ["cdx", "CDX Blueprint"],
                      ["architecture", "Full Architecture"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => selectTab(key)}
                      className={`rounded-md px-2.5 py-1 font-medium transition ${
                        tab === key
                          ? "bg-slate-800 text-sky-300"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setFlyoutOpen(false)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500/50"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
              {/* Fly-out table of contents */}
              <nav
                aria-label="Contents"
                className="w-full shrink-0 space-y-1 border-b border-slate-800 bg-slate-900/50 p-3 md:w-52 md:border-b-0 md:border-r"
              >
                <div className="px-2 pb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  Contents
                </div>
                {TOC_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => jumpToSection(item.id)}
                    className="block w-full rounded-md px-2 py-1.5 text-left text-xs text-slate-300 hover:bg-slate-800 hover:text-sky-300"
                  >
                    {item.label}
                  </button>
                ))}
              </nav>

              {/* Scrollable fly-out body */}
              <div className="min-h-0 flex-1 overflow-y-auto p-5">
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
                    <div
                      id="sec-mp"
                      className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5"
                    >
                      <div className="font-mono text-xs font-semibold text-sky-300">
                        1. Marchenko-Pastur Trap (Wider ≠ Smarter)
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                        On T = 492 days,{" "}
                        <span className="font-mono text-slate-100">λ₊ = (1 + √(N/T))²</span>: N=23
                        → 1.479, N=44 → ≈1.687, N=88 → ≈2.025. Split by clock first and let{" "}
                        <code>01_cdx_01</code> compress clans before screening.
                      </p>
                    </div>

                    <div
                      id="sec-mech"
                      className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5"
                    >
                      <div className="font-mono text-xs font-semibold text-indigo-300">
                        2. Mechanism-First, Not Indicator-First
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                        Name who is forced to trade, when, and under what causal{" "}
                        <code>pit_rule</code> (e.g., auction imbalance, roll yield, SEC acceptance
                        timestamp) before branching.
                      </p>
                    </div>

                    <div
                      id="sec-matrix"
                      className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5 md:col-span-2"
                    >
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
                                <td className="py-1.5 pr-3 font-medium text-slate-100">
                                  {row.pillar}
                                </td>
                                <td className="py-1.5 pr-3 font-mono text-sky-300">
                                  {row.clock}
                                </td>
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

                    <div
                      id="sec-reject"
                      className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5 md:col-span-2"
                    >
                      <div className="font-mono text-xs font-semibold text-emerald-300">
                        4. Rejections as Information, Not Failures
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                        A clean <code>REJECTED</code> verdict in <code>data/rejected_registry.json</code>{" "}
                        locks that exact <code>(pod, clock, mechanism, pit_rule)</code> tuple. When
                        nothing clears noise ceilings (<code>mi_ceil_95</code>,{" "}
                        <code>lambda_plus</code>, BH-FDR), emit a quiet cycle and move on.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
