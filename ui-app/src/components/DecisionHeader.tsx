import type { ScanCheck } from "@/types/pattern-scan";

export function DecisionHeader({
  checks,
  lockboxDate,
  elapsedSec,
}: {
  checks: ScanCheck[];
  lockboxDate: string;
  elapsedSec: number | null;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          Lockbox Firewall: <strong className="text-emerald-300">&lt; {lockboxDate} SEALED</strong>
        </span>
        <span>
          Elapsed: <strong className="text-slate-200">{elapsedSec !== null ? `${elapsedSec.toFixed(2)}s` : "—"}</strong>
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {checks.map((chk) => {
          const isProceed = chk.decision === "Proceed to next step";
          return (
            <div key={chk.pattern_code} className="rounded-lg border border-slate-800 bg-slate-900/80 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono text-xs text-slate-400">
                  Gate: {chk.gate_tier} | m={chk.m} | bh_pass={chk.bh_pass_count ?? "N/A"}
                </div>
                <span
                  className={`rounded px-2.5 py-1 font-mono text-xs font-semibold uppercase ${
                    isProceed
                      ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/40"
                      : "bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/40"
                  }`}
                >
                  DECISION: {chk.decision}
                </span>
              </div>
              <div className="mt-2 text-sm font-medium text-slate-100">{chk.pattern_name}</div>
              <div className="mt-3 rounded bg-slate-950/90 p-2.5 font-mono text-xs text-slate-300">
                <div>
                  <span className="text-sky-400">Next:</span> {chk.next_spec_raw || "—"}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                  <span>scope={chk.next_scope ?? "—"}</span>
                  <span>assets={chk.next_assets ?? "—"}</span>
                  <span>time_axis={chk.next_time_axis ?? "—"}</span>
                  <span>params={chk.next_params ?? "—"}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
