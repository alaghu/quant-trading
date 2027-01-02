import Link from "next/link";
import { LanesDashboardClient } from "@/components/LanesDashboardClient";
import { getDataLanesSnapshot } from "@/lib/lanes-store";

export const dynamic = "force-dynamic";

export default function LanesPage() {
  const snap = getDataLanesSnapshot();
  const counts = {
    cdx: snap.lanes.filter((l) => l.bucket === "Available for CDX").length,
    lab: snap.lanes.filter((l) => l.bucket === "Lab Only").length,
    backlog: snap.lanes.filter((l) => l.bucket === "Backlog (Cost > $10)").length,
  };

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Data Lanes Dashboard</h1>
          <p className="text-xs text-slate-400">
            Read-only 3-bucket taxonomy · Lockbox &lt; {snap.lockboxCutoff} · {snap.backlogRule}
          </p>
        </div>
        <div className="flex gap-3 text-xs font-mono">
          <Link href="/cdx" className="underline text-sky-300">CDX</Link>
          <Link href="/strategy" className="underline text-sky-300">STG</Link>
          <Link href="/paper" className="underline text-sky-300">EXE</Link>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 font-mono text-sm">
        <div className="rounded-lg border border-emerald-500/40 bg-slate-900 p-4">Available for CDX: {counts.cdx}</div>
        <div className="rounded-lg border border-amber-500/40 bg-slate-900 p-4">Lab Only: {counts.lab}</div>
        <div className="rounded-lg border border-slate-700 bg-slate-900 p-4">Backlog (Cost &gt; $10): {counts.backlog}</div>
      </div>

      <LanesDashboardClient lanes={snap.lanes} combos={snap.combos} />
    </main>
  );
}
