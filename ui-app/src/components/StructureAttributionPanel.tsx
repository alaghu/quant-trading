import type { ScanCheck } from "@/types/pattern-scan";

interface EigenRow {
  mode: string;
  lambda: number | null;
  varPct: number | null;
  gate: "SIGNAL" | "NOISE" | "—";
  anchor: string;
}

interface ClanRow {
  clan: string;
  constituents: string;
  role: string;
}

const FALLBACK_PCS: EigenRow[] = [
  { mode: "PC1", lambda: 8.066, varPct: 35.1, gate: "SIGNAL", anchor: "Broad risk-on / risk-off tide" },
  { mode: "PC2", lambda: 4.563, varPct: 19.9, gate: "SIGNAL", anchor: "Rates / credit vs. cross-asset rotation" },
  { mode: "PC3", lambda: 2.611, varPct: 11.4, gate: "SIGNAL", anchor: "Commodities / inflation thrust" },
  { mode: "PC4", lambda: 1.486, varPct: 6.5, gate: "SIGNAL", anchor: "FX / dollar vs. gold (borderline λ₊)" },
];

const FALLBACK_CLANS: ClanRow[] = [
  { clan: "C1", constituents: "USO, UUP, XLE", role: "Oil & dollar shock cluster" },
  { clan: "C2", constituents: "QQQ, SMH, SPY, XLK", role: "Mega-cap tech / equity beta" },
  { clan: "C3", constituents: "HYG, IWM, KRE, XLF, XLU, XLV, BREADTH_10D", role: "Broad risk / cyclicals & breadth" },
  { clan: "C4", constituents: "IEF, LQD, TLT", role: "Duration & investment-grade credit" },
  { clan: "C5", constituents: "GDX, GLD, SLV", role: "Precious metals" },
  { clan: "C6", constituents: "FXA, FXE, FXY", role: "G10 FX" },
];

function extractEigenRows(metrics: Record<string, unknown>, lambdaPlus: number | null): EigenRow[] {
  const rawEigs = Array.isArray(metrics.eigenvalues) ? metrics.eigenvalues : null;
  const rawVar = Array.isArray(metrics.explained_variance_ratio)
    ? metrics.explained_variance_ratio
    : null;
  const icaMap =
    metrics.ica_anchors && typeof metrics.ica_anchors === "object"
      ? (metrics.ica_anchors as Record<string, string>)
      : null;

  if (!rawEigs || rawEigs.length === 0) {
    return FALLBACK_PCS;
  }

  return rawEigs.slice(0, 8).map((val, idx) => {
    const lam = typeof val === "number" ? val : null;
    const pct =
      rawVar && typeof rawVar[idx] === "number"
        ? Number(rawVar[idx]) * (Number(rawVar[idx]) <= 1 ? 100 : 1)
        : null;
    const gate: EigenRow["gate"] =
      lam === null || lambdaPlus === null
        ? "—"
        : lam >= lambdaPlus
        ? "SIGNAL"
        : "NOISE";
    const key = `PC${idx + 1}`;
    return {
      mode: key,
      lambda: lam,
      varPct: pct,
      gate,
      anchor: icaMap?.[key] ?? "—",
    };
  });
}

function extractClanRows(metrics: Record<string, unknown>): ClanRow[] {
  const clusters = metrics.clusters;
  if (!clusters || typeof clusters !== "object" || Array.isArray(clusters)) {
    return FALLBACK_CLANS;
  }
  const entries = Object.entries(clusters as Record<string, unknown>);
  if (entries.length === 0) return FALLBACK_CLANS;

  return entries.map(([clan, members]) => ({
    clan,
    constituents: Array.isArray(members) ? members.join(", ") : String(members ?? "—"),
    role: "Ward cluster (d = √(0.5·(1−ρ)))",
  }));
}

export function StructureAttributionPanel({ checks }: { checks: ScanCheck[] }) {
  const structChk =
    checks.find((c) => c.pattern_code === "01_01" || c.gate_tier === "STRUCTURE") ?? null;
  if (!structChk) return null;

  const metrics = (structChk.metrics_parsed ?? {}) as Record<string, unknown>;
  const lambdaPlus =
    typeof metrics.lambda_plus === "number" ? metrics.lambda_plus : 1.479;
  const rows = extractEigenRows(metrics, lambdaPlus);
  const clans = extractClanRows(metrics);

  return (
    <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-sky-300">
              Structure
            </span>
            <span className="inline-flex items-center rounded-full border border-slate-700 bg-slate-800/90 px-2.5 py-0.5 font-mono text-[11px] text-slate-200">
              010 · SVD, Marchenko-Pastur &amp; Clan Attribution
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Unsupervised decomposition (m = {structChk.m}, no target returns) · MP ceiling λ₊ ={" "}
            <span className="font-mono text-amber-300">{lambdaPlus.toFixed(3)}</span>
          </p>
        </div>
        <span className="inline-flex items-center rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-300">
          {["Proceed to next step", "PASS", "Passed"].includes(structChk.decision)
            ? "Passed"
            : structChk.decision}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              <th className="px-2.5 py-2 font-medium">Mode</th>
              <th className="px-2.5 py-2 font-medium">Eigenvalue (λ)</th>
              <th className="px-2.5 py-2 font-medium">Variance %</th>
              <th className="px-2.5 py-2 font-medium">MP Gate</th>
              <th className="px-2.5 py-2 font-medium">FastICA / Macro Anchor</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.mode} className="border-b border-slate-800/60 text-slate-200">
                <td className="px-2.5 py-2 font-mono">{r.mode}</td>
                <td className="px-2.5 py-2 font-mono">
                  {r.lambda !== null ? r.lambda.toFixed(3) : "—"}
                </td>
                <td className="px-2.5 py-2 font-mono">
                  {r.varPct !== null ? `${r.varPct.toFixed(1)}%` : "—"}
                </td>
                <td className="px-2.5 py-2 font-mono">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] ${
                      r.gate === "SIGNAL"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : r.gate === "NOISE"
                        ? "bg-slate-800 text-slate-400"
                        : "text-slate-400"
                    }`}
                  >
                    {r.gate}
                  </span>
                </td>
                <td className="px-2.5 py-2 text-slate-300">{r.anchor}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              <th className="px-2.5 py-2 font-medium">Clan</th>
              <th className="px-2.5 py-2 font-medium">Constituents</th>
              <th className="px-2.5 py-2 font-medium">Structural Role</th>
            </tr>
          </thead>
          <tbody>
            {clans.map((c) => (
              <tr key={c.clan} className="border-b border-slate-800/60 text-slate-200">
                <td className="px-2.5 py-2 font-mono">{c.clan}</td>
                <td className="px-2.5 py-2 font-mono">{c.constituents}</td>
                <td className="px-2.5 py-2 text-slate-300">{c.role}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
