import type { PaperNamespaceSummary } from "@/lib/paper-store";

const ACCOUNT_META: Record<string, { label: string; account: string }> = {
  qullamaggie_orb_v2: { label: "ORB v2", account: "PA33RRIFR90R" },
  qullamaggie_orb_v3: { label: "ORB v3", account: "PA3BUN06W" },
};

export function PaperRunnerPanel({ namespaces }: { namespaces: PaperNamespaceSummary[] }) {
  return (
    <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-slate-100">Paper Runner Visibility (Read-Only)</h2>
          <p className="text-xs text-slate-400">
            Isolated from 2024–2025 IS scan discovery · Reads state.json and JSONL tails on disk
          </p>
        </div>
        <span className="rounded bg-amber-500/15 px-2.5 py-1 font-mono text-xs text-amber-300 ring-1 ring-amber-500/40">
          PAPER ONLY
        </span>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {namespaces.map((ns) => {
          const meta = ACCOUNT_META[ns.strategy] ?? { label: ns.strategy, account: "PAPER" };
          const latestDate = String(ns.latest_session?.session_date ?? "—");
          return (
            <div key={ns.strategy} className="rounded-lg border border-slate-800 bg-slate-950/80 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold text-slate-100">{meta.label}</div>
                  <div className="font-mono text-xs text-slate-400">{ns.strategy}</div>
                </div>
                <span className="rounded bg-slate-800 px-2 py-1 font-mono text-xs text-sky-300">
                  {meta.account}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 text-center font-mono text-xs">
                <div className="rounded bg-slate-900 p-2">
                  <div className="text-slate-400">Latest Session</div>
                  <div className="mt-0.5 text-slate-100">{latestDate}</div>
                </div>
                <div className="rounded bg-slate-900 p-2">
                  <div className="text-slate-400">Candidates</div>
                  <div className="mt-0.5 text-emerald-300">
                    {ns.candidate_stats.accepted}/{ns.candidate_stats.total}
                  </div>
                </div>
                <div className="rounded bg-slate-900 p-2">
                  <div className="text-slate-400">Err Bytes</div>
                  <div className="mt-0.5 text-slate-100">{ns.err_log_bytes}</div>
                </div>
              </div>

              <div className="mt-3 font-mono text-[11px] text-slate-500">
                tracked_keys={ns.tracked_count} · events={ns.recent_events.length} · dir={ns.dir}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
