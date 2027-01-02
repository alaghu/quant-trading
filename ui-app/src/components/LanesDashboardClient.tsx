"use client";

import { useMemo, useState } from "react";
import type { DataLaneItem, JoinReadiness, LaneBucket } from "@/lib/lanes-store";

interface ComboItem {
  id: string;
  pair: string;
  readiness: JoinReadiness;
  pitRule: string;
  maxM: number;
}

const BUCKETS: Array<"ALL" | LaneBucket> = [
  "ALL",
  "Available for CDX",
  "Lab Only",
  "Backlog (Cost > $10)",
];

const JOINS: Array<"ALL" | JoinReadiness> = [
  "ALL",
  "CDX + CDX",
  "CDX + Lab",
  "Blocked by Cost",
];

const GATE_STYLE: Record<string, string> = {
  STG: "border-emerald-500/50 bg-emerald-500/15 text-emerald-200",
  "BH-FDR": "border-sky-500/50 bg-sky-500/15 text-sky-200",
  "m=0": "border-indigo-500/50 bg-indigo-500/15 text-indigo-200",
  receipt: "border-amber-500/50 bg-amber-500/15 text-amber-200",
};

const JOIN_STYLE: Record<string, string> = {
  "CDX + CDX": "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  "CDX + Lab": "border-amber-500/40 bg-amber-500/10 text-amber-300",
  "Blocked by Cost": "border-rose-500/40 bg-rose-500/10 text-rose-300",
};

export function LanesDashboardClient({
  lanes,
  combos,
}: {
  lanes: DataLaneItem[];
  combos: ComboItem[];
}) {
  const [bucket, setBucket] = useState<"ALL" | LaneBucket>("ALL");
  const [joinReady, setJoinReady] = useState<"ALL" | JoinReadiness>("ALL");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return lanes.filter((l) => {
      if (bucket !== "ALL" && l.bucket !== bucket) return false;
      if (joinReady !== "ALL" && l.joinReady !== joinReady) return false;
      if (!q) return true;
      return (
        l.label.toLowerCase().includes(q) ||
        l.pivotAxis.toLowerCase().includes(q) ||
        l.note.toLowerCase().includes(q) ||
        l.highestGate.toLowerCase().includes(q)
      );
    });
  }, [lanes, bucket, joinReady, query]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs font-mono">
        <div className="flex flex-wrap gap-1.5">
          {BUCKETS.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBucket(b)}
              className={`rounded px-2.5 py-1 border ${
                bucket === b
                  ? "border-sky-400 bg-sky-500/20 text-sky-200"
                  : "border-slate-700 bg-slate-950 text-slate-300"
              }`}
            >
              {b}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={joinReady}
            onChange={(e) => setJoinReady(e.target.value as "ALL" | JoinReadiness)}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-200"
          >
            {JOINS.map((j) => (
              <option key={j} value={j}>
                Join: {j}
              </option>
            ))}
          </select>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter lane / gate / pivot..."
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-100"
          />
        </div>
      </div>

      <section className="rounded-lg border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="mb-3 text-sm font-semibold">Cross-Dataset Hypothesis Combos</h2>
        <div className="grid gap-2 text-xs font-mono">
          {combos.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950 px-3 py-2"
            >
              <span>{c.pair}</span>
              <span className="rounded border border-slate-700 px-2 py-0.5">{c.readiness}</span>
              <span className="text-slate-400">{c.pitRule}</span>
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
            {filtered.map((lane) => (
              <tr key={lane.id} className="border-b border-slate-800/60">
                <td className="p-3">{lane.label}</td>
                <td className="p-3">{lane.bucket}</td>
                <td className="p-3">
                  <span className={`rounded border px-1.5 py-0.5 ${GATE_STYLE[lane.highestGate] ?? "border-slate-700 bg-slate-950 text-slate-200"}`}>
                    {lane.highestGate}
                  </span>
                </td>
                <td className="p-3">
                  <span className={`rounded border px-1.5 py-0.5 ${JOIN_STYLE[lane.joinReady] ?? "border-slate-700 bg-slate-950 text-slate-200"}`}>
                    {lane.joinReady}
                  </span>
                </td>
                <td className="p-3 whitespace-nowrap">{lane.pivotAxis}</td>
                <td className="p-3 text-slate-400">{lane.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
