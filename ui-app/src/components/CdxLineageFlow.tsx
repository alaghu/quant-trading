import type { CdxRunIteration } from "@/lib/cdx-lineage";
"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { LineageSetNode, LineageStatus } from "@/components/CdxLineageSwimlane";

const PIVOT_LABELS: Record<string, string> = {
  next_day_abs_ret: "Next Day abs_return",
  next_day_ret: "Next Day return",
  overnight_vs_intraday: "Overnight vs Intraday",
  hmm_entropy_regime: "HMM + Entropy Regime",
  lead_lag_coint: "Lead-Lag Cointegration",
  staircase_and_notebook_audit: "Staircase Audit",
};

const formatPivotValue = (
  raw?: string | null,
  opts?: { nextStage?: string; nextMode?: string; target?: string }
) => {
  const fromMode = opts?.nextMode ? PIVOT_LABELS[opts.nextMode] || opts.nextMode : null;
  if (!raw) return fromMode || "pivot";

  const cleaned = raw.replace(/^Δ\s*/, "").trim();
  if (PIVOT_LABELS[cleaned]) return PIVOT_LABELS[cleaned];

  const bareAxes = cleaned.replace(/^pivot\s*\(([^)]+)\)$/i, "$1").trim();
  if (/^(pod|clock|pit|target|mode)(\s*[·+/,]\s*(pod|clock|pit|target|mode))*$/i.test(bareAxes)) {
    const parts: string[] = [];
    if (opts?.target) parts.push(opts.target);
    if (fromMode) parts.push(fromMode);
    if (parts.length > 0) return parts.join(" · ");
    return bareAxes.includes("target") ? "Target Lens Pivot" : "PIT Lens Pivot";
  }

  const parts = bareAxes
    .split(/[+·,]|\s+\|\s+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const val = x.includes("=") ? x.split("=").pop()!.trim() : x;
      return PIVOT_LABELS[val] || val;
    });

  return parts.length > 0 ? parts.join(" · ") : cleaned;
};

const formatStageVerdictLine = (status: LineageStatus, stage: string, idx: number, total: number) => {
  const passed = status === "PROCEED_OR_STRUCTURE" || status === "CONTROL_ANCHOR";
  const verdict = passed ? "Passed" : "Failed";
  const isScreen = /screen|mi|lasso|decomp/i.test(stage) || idx === total - 1;
  if (idx === total - 1 && total >= 3) return `Screen : 020 - MI : ${verdict}`;
  return isScreen
    ? `Screen : 020 - MI : ${verdict}`
    : `Structure : 010 - SVD : ${verdict}`;
};

const STATUS_STYLE: Record<LineageStatus, string> = {
  PROCEED_OR_STRUCTURE: "border-emerald-400/70 bg-emerald-950/70 text-emerald-100",
  CONTROL_ANCHOR: "border-sky-400/70 bg-sky-950/70 text-sky-100",
  AUDIT_ONLY: "border-amber-400/70 bg-amber-950/70 text-amber-100",
  REJECTED: "border-rose-500/90 ring-1 ring-rose-500/80 ring-offset-2 ring-offset-slate-950 bg-rose-950/70 text-rose-100",
  ERROR_ENV: "border-rose-500/80 ring-1 ring-rose-500/70 ring-offset-2 ring-offset-slate-950 bg-rose-950/60 text-rose-100",
  PENDING_RECEIPT: "border-slate-700 bg-slate-900/90 text-slate-300",
};

const CDX_BORDER = "border-sky-400/70";

function cdxStageSurface(stage: string, status: LineageStatus): string {
  if (status === "PENDING_RECEIPT") {
    return `${CDX_BORDER} bg-slate-950/85 text-slate-400`;
  }
  if (stage.startsWith("Screen")) {
    return `${CDX_BORDER} bg-teal-950/70 text-teal-100`;
  }
  return `${CDX_BORDER} bg-indigo-950/65 text-indigo-100`;
}

function stageLabel(node: LineageSetNode): string {
  if (node.status === "PENDING_RECEIPT") return `Pending : ${node.pod}`;
  const delta = node.pivotDelta ?? "";
  if (delta.includes("hmm_entropy_regime")) return "Structure : 020 - HMM & Entropy";
  if (delta.includes("overnight_vs_intraday")) return "Structure : 012 - Overnight/ID";
  if (delta.includes("next_day_abs_ret") || delta.includes("next_day_ret")) {
    return "Screen : 010 - MI";
  }
  return "Structure : 010 - SVD";
}

export function CdxLineageFlow({
  nodes,
  runsBySet = {},
  lockboxDate = "2026-01-01",
}: {
  nodes: LineageSetNode[];
  runsBySet?: Record<string, CdxRunIteration[]>;
  lockboxDate?: string;
}) {
  const [selectedSetId, setSelectedSetId] = useState<string>(nodes[0]?.id ?? "");
  const [selectedStepId, setSelectedStepId] = useState<string>("iter-root");

  useEffect(() => {
    if (!nodes.length) return;
    if (!nodes.some((n) => n.id === selectedSetId)) {
      setSelectedSetId(nodes[0].id);
    }
  }, [nodes, selectedSetId]);

  const activeSet = nodes.find((n) => n.id === selectedSetId) ?? nodes[0] ?? null;

  const { flowNodes, flowEdges, steps } = useMemo(() => {
    if (!activeSet) return { flowNodes: [], flowEdges: [], steps: [] };

    const stage = stageLabel(activeSet);
      const rawSetRuns =
        runsBySet[activeSet.setLabel] ??
        runsBySet[activeSet.id] ??
        [];
      const iterCount = Math.max(1, rawSetRuns.length || activeSet.iters || 1);
      const stepList =
        rawSetRuns.length > 0
          ? rawSetRuns.map((run, idx) => {
              const prev = idx > 0 ? rawSetRuns[idx - 1] : null;
              const diffs: string[] = [];
              if (prev?.pod && run.pod && prev.pod !== run.pod) diffs.push("pod");
              if (prev?.clock && run.clock && prev.clock !== run.clock) diffs.push("clock");
              if (prev?.pit_rule && run.pit_rule && prev.pit_rule !== run.pit_rule) diffs.push("pit");
              if (prev?.target && run.target && prev.target !== run.target) diffs.push("target");
              if (prev?.mode && run.mode && prev.mode !== run.mode) diffs.push("mode");
              const runStatus = (run.status || activeSet.status) as LineageStatus;
              const runFailureAxis =
                run.failure_axis ||
                (runStatus === "ERROR_ENV"
                  ? "ROUTING_OR_ENV"
                  : runStatus === "REJECTED"
                    ? "BH_FDR_GATE"
                    : undefined);
              const runDelta =
                diffs.length > 0
                  ? `Δ ${diffs.join("+")}`
                  : run.mode
                    ? `mode=${run.mode}`
                    : idx === 0
                      ? "baseline_seed"
                      : activeSet.pivotDelta || "same_lens";
              return {
                id: `iter-${idx + 1}`,
                title: `Iter ${idx + 1}`,
                stage: run.mode ? `Mode : ${run.mode}` : idx === rawSetRuns.length - 1 ? stage : "Structure : 010 - SVD",
                status: runStatus,
                delta: runDelta,
                failureAxis: runFailureAxis,
                exitCode: run.exit_code ?? null,
                revisitCondition: run.revisit_condition ?? activeSet.revisitCondition,
                nextStep:
                  idx < rawSetRuns.length - 1
                    ? `Pivot -> Iter ${idx + 2}`
                    : activeSet.nextStep,
              };
            })
          : Array.from({ length: iterCount }, (_, i) => {
              const iterNum = i + 1;
              const isLast = iterNum === iterCount;
              return {
                id: `iter-${iterNum}`,
                title: `Iter ${iterNum}`,
                stage: isLast ? stage : "Structure : 010 - SVD",
                status: isLast ? activeSet.status : ("PROCEED_OR_STRUCTURE" as LineageStatus),
                delta: isLast ? activeSet.pivotDelta : "baseline_seed",
                failureAxis: isLast ? activeSet.failureAxis : undefined,
                exitCode: null,
                revisitCondition: activeSet.revisitCondition,
                nextStep: isLast ? activeSet.nextStep : `Pivot -> Iter ${iterNum + 1}`,
              };
            });

      const flowNodes: Node[] = [
        ...stepList.map((s, idx) => {
          const isSelected = s.id === selectedStepId;
          const isFailed = s.status === "REJECTED" || s.status === "ERROR_ENV";
          const isPassed = s.status === "PROCEED_OR_STRUCTURE" || s.status === "CONTROL_ANCHOR";
          const ringCls = isFailed
            ? "border-rose-500/90 ring-1 ring-rose-500/80 ring-offset-2 ring-offset-slate-950 bg-rose-950/50"
            : isPassed
              ? "border-emerald-500/80 ring-1 ring-emerald-500/70 ring-offset-2 ring-offset-slate-950 bg-emerald-950/20"
              : "border-slate-700 bg-slate-900/90";
          const pillCls = isFailed
            ? "border-rose-500/70 bg-rose-500/15 text-rose-200"
            : isPassed
              ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-200"
              : "border-slate-700 bg-slate-900/90 text-slate-200";
          const verdictLine = formatStageVerdictLine(s.status, s.stage, idx, stepList.length);
          return {
            id: s.id,
            position: { x: idx * 345, y: 52 },
            data: {
              label: (
                <div className={`relative w-[295px] rounded-lg border p-3 text-left transition ${ringCls} ${isSelected ? "shadow-lg shadow-sky-950/50" : ""}`}>
                  <span className="absolute -right-3 -top-3 z-10 flex h-6 w-6 items-center justify-center rounded-full border border-slate-600 bg-slate-900 font-mono text-[11px] font-bold text-slate-100 shadow">
                    {idx + 1}
                  </span>
                  <div className="truncate pr-4 text-xs font-semibold text-slate-100">
                    {activeSet.setLabel}
                  </div>
                  <div className="mt-1 truncate font-mono text-[11px] text-slate-300">
                    {verdictLine}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-slate-400">
                    {s.stage}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${pillCls}`}>
                      {s.status}
                    </span>
                    {s.failureAxis ? (
                      <span className="rounded border border-rose-500/60 bg-rose-950/80 px-1.5 py-0.5 font-mono text-[10px] text-rose-200">
                        {s.failureAxis}
                      </span>
                    ) : null}
                  </div>
                  <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-slate-950 !bg-sky-400" />
                  <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-slate-950 !bg-sky-400" />
                </div>
              ),
            },
            style: { background: "transparent", border: "none", padding: 0 },
          };
        }),
        {
          id: "ranked-candidate",
          position: { x: stepList.length * 345, y: 86 },
          data: {
            label: (
              <div className="w-[185px] rounded-lg border border-amber-400/70 ring-1 ring-amber-400/50 ring-offset-2 ring-offset-slate-950 bg-amber-950/30 p-2.5 text-left">
                <div className="font-mono text-[10px] uppercase tracking-wider text-amber-300">
                  Ranked Candidate
                </div>
                <div className="mt-1 truncate text-xs font-semibold text-amber-100">
                  {rawSetRuns[rawSetRuns.length - 1]?.target || activeSet.setLabel.split(" - ")[0] || "QQQ"}
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-amber-200/80">
                  {formatPivotValue(activeSet.pivotDelta)}
                </div>
                <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-slate-950 !bg-amber-300" />
              </div>
            ),
          },
          style: { background: "transparent", border: "none", padding: 0 },
        },
      ];

      const flowEdges: Edge[] = [
        ...stepList.slice(0, -1).map((s, idx) => {
          const next = stepList[idx + 1];
          const prevFailed = s.status === "REJECTED" || s.status === "ERROR_ENV";
          const dashed = prevFailed || activeSet.status === "REJECTED" || activeSet.status === "PENDING_RECEIPT";
          const label = formatPivotValue(next?.delta || activeSet.pivotDelta, { nextStage: next?.stage, nextMode: rawSetRuns[idx + 1]?.mode, target: rawSetRuns[idx + 1]?.target || rawSetRuns[rawSetRuns.length - 1]?.target });
          return {
            id: `${s.id}->${next.id}`,
            source: s.id,
            target: next.id,
            type: "smoothstep",
            label,
            animated: !prevFailed && activeSet.status === "PROCEED_OR_STRUCTURE",
            style: {
              stroke: prevFailed ? "#fb7185" : "#10b981",
              strokeWidth: prevFailed ? 2.2 : 1.6,
              strokeDasharray: dashed ? "5 4" : undefined,
            },
            labelStyle: { fill: "#e2e8f0", fontSize: 10, fontFamily: "monospace" },
            labelBgStyle: { fill: "#0f172a", fillOpacity: 0.96 },
            labelBgPadding: [8, 4] as [number, number],
            labelBgBorderRadius: 6,
          };
        }),
        ...(stepList.length > 0
          ? [
              {
                id: `${stepList[stepList.length - 1].id}->ranked-candidate`,
                source: stepList[stepList.length - 1].id,
                target: "ranked-candidate",
                type: "smoothstep",
                label: "Rank Queue",
                style: { stroke: "#f59e0b", strokeWidth: 1.5, strokeDasharray: "4 3" },
                labelStyle: { fill: "#fde68a", fontSize: 10, fontFamily: "monospace" },
                labelBgStyle: { fill: "#0f172a", fillOpacity: 0.96 },
            labelBgPadding: [8, 4] as [number, number],
            labelBgBorderRadius: 6,
              },
            ]
          : []),
      ];

    return { flowNodes, flowEdges, steps: stepList };
  }, [activeSet, nodes, runsBySet, selectedStepId]);

  const activeStep = steps.find((s) => s.id === selectedStepId) ?? steps[steps.length - 1] ?? null;

  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-slate-800 bg-slate-950/80 p-4 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">Single-Set CDX Lineage &amp; Pivot DAG</h2>
          <p className="truncate text-xs text-slate-400">
            Lockbox &lt; {lockboxDate} · Iterations &amp; pivots for one Set at a time
          </p>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-300">
          <span className="font-mono text-slate-400">Set</span>
          <select
            value={activeSet?.id ?? ""}
            onChange={(e) => {
              setSelectedSetId(e.target.value);
              setSelectedStepId("iter-1");
            }}
            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
          >
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.setLabel} ({n.status})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-[1fr_300px]">
        <div className="h-[440px] min-h-[440px] min-w-0 w-full rounded-lg border border-slate-800 bg-slate-950">
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            fitView
              fitViewOptions={{ padding: 0.25 }}
              onNodeClick={(_, node) => setSelectedStepId(node.id)}
            >
            <Background gap={18} color="#1e293b" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        <aside className="min-w-0 rounded-lg border border-slate-800 bg-slate-900/70 p-3.5 text-xs">
          {activeSet && activeStep ? (
            <div className="space-y-2.5">
              <div className="font-semibold text-slate-100">{activeSet.setLabel}</div>
              <div className="font-mono text-[11px] text-sky-300">
                {activeStep.title} · {activeStep.stage}
              </div>
              <div className="text-slate-300">
                <span className="text-slate-500">Status:</span> {activeStep.status}
              </div>
              <div className="text-slate-300">
                <span className="text-slate-500">Pod:</span> <code>{activeSet.pod}</code>
              </div>
              {activeSet.failureAxis && (
                <div className="text-amber-200">
                  <span className="text-slate-500">Failure axis:</span> {activeSet.failureAxis}
                </div>
              )}
              {activeSet.pivotDelta && (
                <div className="break-all text-indigo-200">
                  <span className="text-slate-500">Pivot delta:</span> {activeSet.pivotDelta}
                </div>
              )}
              <div className="text-slate-300">
                <span className="text-slate-500">Next step:</span> {activeStep.nextStep}
              </div>
              {activeSet.revisitCondition && (
                <div className="rounded border border-slate-800 bg-slate-950 p-2 text-slate-400">
                  {activeSet.revisitCondition}
                </div>
              )}
            </div>
          ) : (
            <p className="text-slate-400">No Set selected.</p>
          )}
        </aside>
      </div>
    </section>
  );
}
