"use client";

import { useMemo, useState } from "react";

export type LineageStatus =
  | "PROCEED_OR_STRUCTURE"
  | "CONTROL_ANCHOR"
  | "AUDIT_ONLY"
  | "REJECTED"
  | "ERROR_ENV"
  | "PENDING_RECEIPT";

export interface LineageSetNode {
  id: string;
  setLabel: string;
  pod: string;
  iters: number;
  status: LineageStatus;
  failureAxis?: string;
  pivotDelta?: string;
  nextStep: string;
  revisitCondition?: string;
  twinFlag?: string;
}

const STATUS_PILL: Record<LineageStatus, string> = {
  PROCEED_OR_STRUCTURE: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  CONTROL_ANCHOR: "border-sky-500/40 bg-sky-500/15 text-sky-300",
  AUDIT_ONLY: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  REJECTED: "border-rose-500/50 bg-rose-500/15 text-rose-300",
  ERROR_ENV: "border-orange-500/40 bg-orange-500/15 text-orange-300",
  PENDING_RECEIPT: "border-slate-700 bg-slate-800/80 text-slate-300",
};

export function CdxLineageSwimlane({
  nodes,
  lockboxDate = "2026-01-01",
}: {
  nodes: LineageSetNode[];
  lockboxDate?: string;
}) {
  const [filter, setFilter] = useState<"ALL" | "ACTIONABLE" | "PENDING">("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(nodes[0]?.id ?? null);

  const visible = useMemo(() => {
    if (filter === "ACTIONABLE") return nodes.filter((n) => n.status !== "PENDING_RECEIPT");
    if (filter === "PENDING") return nodes.filter((n) => n.status === "PENDING_RECEIPT");
    return nodes;
  }, [nodes, filter]);

  const selected = visible.find((n) => n.id === selectedId) ?? visible[0] ?? null;

  return (
    <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/80 p-4 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-sm font-semibold">CDX Lineage &amp; Pivot Swimlane</h2>
          <p className="text-xs text-slate-400">
            Read-only sidecar view · Lockbox &lt; {lockboxDate} · DB &amp; paper runners sealed
          </p>
        </div>
        <div className="flex items-center gap-1.5 font-mono text-xs">
          {(["ALL", "ACTIONABLE", "PENDING"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded-md border px-2.5 py-1 ${
                filter === tab
                  ? "border-sky-400 bg-sky-500/20 text-sky-200"
                  : "border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="relative space-y-2.5">
          {visible.map((node) => {
            const active = selected?.id === node.id;
            const dashed = node.status === "REJECTED" || node.status === "PENDING_RECEIPT";
            return (
              <button
                key={node.id}
                type="button"
                onClick={() => setSelectedId(node.id)}
                className={`grid w-full grid-cols-[1.2fr_auto_1.1fr] items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
                  active
                    ? "border-sky-400/70 bg-slate-900"
                    : "border-slate-800 bg-slate-900/50 hover:border-slate-700"
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-slate-100">{node.setLabel}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-400">
                    <span>{node.pod}</span>
                    <span>·</span>
                    <span>iters={node.iters}</span>
                  </div>
                </div>

                <div className="flex flex-col items-center gap-1">
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${STATUS_PILL[node.status]}`}
                  >
                    {node.status}
                  </span>
                  <svg width="84" height="10" viewBox="0 0 84 10" className="overflow-visible">
                    <path
                      d="M 2 5 C 30 5, 54 5, 82 5"
                      fill="none"
                      stroke={node.status === "REJECTED" ? "#fb7185" : "#64748b"}
                      strokeWidth="1.5"
                      strokeDasharray={dashed ? "4 3" : undefined}
                    />
                  </svg>
                </div>

                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap gap-1">
                    {node.failureAxis && (
                      <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                        {node.failureAxis}
                      </span>
                    )}
                    {node.pivotDelta && (
                      <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200">
                        {node.pivotDelta}
                      </span>
                    )}
                  </div>
                  <div className="truncate text-xs text-slate-300">{node.nextStep}</div>
                </div>
              </button>
            );
          })}
        </div>

        <aside className="rounded-lg border border-slate-800 bg-slate-900/70 p-3.5 text-xs">
          {selected ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="font-semibold text-slate-100">{selected.setLabel}</div>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${STATUS_PILL[selected.status]}`}
                >
                  {selected.status}
                </span>
              </div>
              <div className="space-y-1.5 text-slate-300">
                <div><span className="text-slate-500">Pod:</span> <code className="text-slate-200">{selected.pod}</code></div>
                <div><span className="text-slate-500">Next step:</span> {selected.nextStep}</div>
                {selected.failureAxis && <div><span className="text-slate-500">Failure axis:</span> {selected.failureAxis}</div>}
                {selected.pivotDelta && <div><span className="text-slate-500">Pivot delta:</span> {selected.pivotDelta}</div>}
                {selected.twinFlag && <div><span className="text-slate-500">Twin check:</span> {selected.twinFlag}</div>}
                {selected.revisitCondition && (
                  <div className="rounded border border-slate-800 bg-slate-950 p-2 text-slate-400">
                    {selected.revisitCondition}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="text-slate-400">No sets match this filter.</p>
          )}
        </aside>
      </div>
    </section>
  );
}
