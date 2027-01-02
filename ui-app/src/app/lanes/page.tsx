import Link from "next/link";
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

      <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="mb-3 text-sm font-semibold">Cross-Dataset Hypothesis Combos</h2>
        <div className="grid gap-2 text-xs font-mono">
          {snap.combos.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950 px-3 py-2">
              <span>{c.pair}</span>
              <span>{c.readiness}</span>
              <span>{c.pitRule}</span>
              <span>m &le; {c.maxM}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/70">
        <table className="w-full text-left text-xs font-mono">
          <thead className="border-b border-slate-800 text-slate-400">
            <tr>
              <th className="p-3">Lane</th>
              <th className="p-3">Bucket</th>
              <th className="p-3">Gate</th>
              <th className="p-3">Join Ready</th>
              <th className="p-3">Pivot Axis</th>
              <th className="p-3">Note</th>
            </tr>
          </thead>
          <tbody>
            {snap.lanes.map((lane) => (
              <tr key={lane.id} className="border-b border-slate-800/60">
                <td className="p-3">{lane.label}</td>
                <td className="p-3">{lane.bucket}</td>
                <td className="p-3">{lane.highestGate}</td>
                <td className="p-3">{lane.joinReady}</td>
                <td className="p-3">{lane.pivotAxis}</td>
                <td className="p-3 text-slate-400">{lane.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
