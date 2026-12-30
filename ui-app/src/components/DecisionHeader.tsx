import type { ScanCheck, ScanFeature } from "@/types/pattern-scan";

function formatCheckPill(chk: ScanCheck): string {
  const tierRaw = (chk.gate_tier || "").toUpperCase();
  const tierLabel =
    tierRaw === "STRUCTURE"
      ? "Structure"
      : tierRaw === "SCREEN"
      ? "Screen"
      : "Strategy";

  const code =
    chk.pattern_code === "01_01"
      ? "010"
      : chk.pattern_code === "02_01"
      ? "020"
      : chk.pattern_code === "03_01"
      ? "030"
      : chk.pattern_code === "04_01"
      ? "040"
      : chk.pattern_code;

  const method =
    chk.pattern_code === "01_01"
      ? "SVD"
      : chk.pattern_code === "02_01"
      ? "MI & Lasso"
      : chk.pattern_name.split("-")[0]?.trim() || chk.pattern_code;

  const outcome =
    chk.decision === "Proceed to next step" ||
    chk.decision === "PASS" ||
    chk.decision === "Passed"
      ? "Passed"
      : chk.decision === "Rejected" ||
        chk.decision === "FAIL" ||
        chk.decision === "Failed"
      ? "Failed"
      : chk.decision;

  return `${tierLabel}: ${code} - ${method}: ${outcome}`;
}

function getStructureLines(chk: ScanCheck, lockboxDate: string): string[] {
  const m = chk.metrics_parsed ?? {};
  const lambdaPlus =
    typeof m.lambda_plus === "number" ? m.lambda_plus.toFixed(3) : null;
  const nSignal = typeof m.n_signal === "number" ? m.n_signal : null;
  const explainedVar =
    typeof m.explained_var_pct === "number"
      ? `${m.explained_var_pct.toFixed(1)}%`
      : null;
  const nCols = typeof chk.n_cols === "number" ? chk.n_cols : null;
  const nRows = typeof chk.n_rows === "number" ? chk.n_rows : null;

  const icaCount =
    m.ica_components && typeof m.ica_components === "object"
      ? Object.keys(m.ica_components).length
      : null;
  const clusterCount =
    m.clusters && typeof m.clusters === "object"
      ? Object.keys(m.clusters).length
      : null;

  const line1Parts = [
    nSignal !== null
      ? `${nSignal} principal component${nSignal === 1 ? "" : "s"} cleared the Marchenko-Pastur noise ceiling`
      : "Marchenko-Pastur eigen-spectrum evaluated",
    lambdaPlus ? `(λ₊ = ${lambdaPlus})` : null,
    explainedVar ? `explaining ${explainedVar} of total variance` : null,
    nCols !== null ? `across ${nCols} series` : null,
    nRows !== null ? `(${nRows} rows).` : ".",
  ].filter(Boolean);

  const line2 =
    icaCount !== null
      ? `FastICA extracted ${icaCount} independent component${icaCount === 1 ? "" : "s"} from the retained signal subspace.`
      : `Gate tier: ${chk.gate_tier} (${chk.decision}).`;

  const line3 = [
    clusterCount !== null
      ? `Hierarchical clustering partitioned series into ${clusterCount} cluster${clusterCount === 1 ? "" : "s"}`
      : `Pattern check ${chk.pattern_code} evaluated`,
    `with m = ${chk.m} FDR trials and lockbox sealed < ${lockboxDate}.`,
  ].join(" ");

  return [line1Parts.join(" "), line2, line3];
}

function getScreenLines(
  chk: ScanCheck,
  lockboxDate: string,
  features: ScanFeature[] = []
): string[] {
  const ceiling = features.find(
    (f) => typeof f.mi_ceil_blk95 === "number"
  )?.mi_ceil_blk95;
  const aboveCeil =
    typeof ceiling === "number"
      ? features.filter(
          (f) => typeof f.mi_nats === "number" && f.mi_nats > ceiling
        ).length
      : null;
  const bhPass =
    typeof chk.bh_pass_count === "number" ? chk.bh_pass_count : null;
  const keptCount = features.filter(
    (f) => f.kept === true || f.kept === 1
  ).length;
  const linearSignalCount = features.filter(
    (f) => f.verdict === "SIGNAL_LINEAR"
  ).length;

  const line1 =
    typeof ceiling === "number" && aboveCeil !== null
      ? `Mutual Information identified ${aboveCeil} of ${features.length} features above the ${ceiling.toFixed(4)} nats block-permutation 95th-percentile ceiling.`
      : `${chk.pattern_name} screened m = ${chk.m} features against the block-permutation noise ceiling.`;

  const line2 =
    bhPass !== null
      ? `${bhPass} of ${chk.m} features passed Benjamini-Hochberg FDR control${chk.bh_method ? ` (${chk.bh_method})` : ""}.`
      : `BH-FDR pass count: N/A (m = ${chk.m}).`;

  const line3 =
    features.length > 0
      ? `Sparse selection retained ${keptCount} feature${keptCount === 1 ? "" : "s"} (${linearSignalCount} SIGNAL_LINEAR) strictly inside the < ${lockboxDate} in-sample firewall.`
      : `Evaluated under ${chk.gate_tier} strictly inside the < ${lockboxDate} in-sample firewall.`;

  return [line1, line2, line3];
}

export function DecisionHeader({
  checks,
  lockboxDate,
  elapsedSec,
  features = [],
}: {
  checks: ScanCheck[];
  lockboxDate: string;
  elapsedSec: number | null;
  features?: ScanFeature[];
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          Lockbox Firewall:{" "}
          <strong className="text-emerald-300">&lt; {lockboxDate} SEALED</strong>
        </span>
        <span>
          Elapsed:{" "}
          <strong className="text-slate-200">
            {elapsedSec !== null ? `${elapsedSec.toFixed(2)}s` : "—"}
          </strong>
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {checks.map((chk) => {
          const isProceed =
            chk.decision === "Proceed to next step" ||
            chk.decision === "PASS" ||
            chk.decision === "Passed";
          const isStructure =
            chk.pattern_code === "01_01" || chk.gate_tier === "STRUCTURE";
          const pillText = formatCheckPill(chk);
          const lines = isStructure
            ? getStructureLines(chk, lockboxDate)
            : getScreenLines(chk, lockboxDate, features);

          return (
            <div
              key={chk.pattern_code}
              className="rounded-lg border border-slate-800 bg-slate-900/80 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                    isProceed
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                  }`}
                >
                  {pillText}
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  m={chk.m} | bh_pass={chk.bh_pass_count ?? "N/A"}
                </span>
              </div>

              <div className="space-y-1.5 text-xs leading-relaxed text-slate-300">
                {lines.map((line, i) => (
                  <p key={i}>{line}</p>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
