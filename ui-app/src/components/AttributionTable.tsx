"use client";

import { useMemo, useState } from "react";
import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  type SortingState,
  useReactTable,
} from "@tanstack/react-table";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ScanFeature } from "@/types/pattern-scan";

const VERDICTS = [
  "ALL",
  "SIGNAL_LINEAR",
  "NONLINEAR_CANDIDATE",
  "LINEAR_KEEP_BH_PASS",
  "LINEAR_KEEP_BH_FAIL",
  "NOISE_OR_TWIN",
] as const;

const columnHelper = createColumnHelper<ScanFeature>();

export function AttributionTable({
  features,
  decision,
}: { features: ScanFeature[]; decision?: string }) {
  const [verdictFilter, setVerdictFilter] = useState<string>("ALL");
  const [bhOnly, setBhOnly] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([{ id: "mi_nats", desc: true }]);

  const filtered = useMemo(
    () =>
      features.filter((f) => {
        if (verdictFilter !== "ALL" && f.verdict !== verdictFilter) return false;
        if (bhOnly && !(f.bh_pass === true || f.bh_pass === 1)) return false;
        return true;
      }),
    [features, verdictFilter, bhOnly]
  );

  const ceiling = useMemo(
    () => features.find((f) => typeof f.mi_ceil_blk95 === "number")?.mi_ceil_blk95 ?? 0,
    [features]
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor("feature", { header: "Feature" }),
      columnHelper.accessor("mi_nats", {
        header: "MI (nats)",
        cell: (info) => info.getValue()?.toFixed(4) ?? "—",
      }),
      columnHelper.accessor("mi_ceil_blk95", {
        header: "Blk95 Ceil",
        cell: (info) => info.getValue()?.toFixed(4) ?? "—",
      }),
      columnHelper.accessor("spearman_rho", {
        header: "Spearman ρ",
        cell: (info) => info.getValue()?.toFixed(4) ?? "—",
      }),
      columnHelper.accessor("p_bh_adj", {
        header: "p_bh_adj",
        cell: (info) => info.getValue()?.toFixed(5) ?? "—",
      }),
      columnHelper.accessor("bh_pass", {
        header: "BH Pass",
        cell: (info) => (info.getValue() === true || info.getValue() === 1 ? "TRUE" : "false"),
      }),
      columnHelper.accessor("lasso_beta", {
        header: "Lasso β",
        cell: (info) => info.getValue()?.toFixed(4) ?? "—",
      }),
      columnHelper.accessor("verdict", { header: "Verdict" }),
      columnHelper.accessor("closest_twin", {
        header: "Closest Twin",
        cell: (info) => info.getValue() ?? "—",
      }),
    ],
    []
  );

  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const isPassed =
    !decision ||
    decision === "Proceed to next step" ||
    decision === "PASS" ||
    decision === "Passed";
  const statusLabel = isPassed ? "Passed" : "Failed";
  const statusClass = isPassed
    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
    : "border-rose-500/40 bg-rose-500/15 text-rose-300";

  return (
    <section className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex w-full flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex w-full items-center justify-between gap-3">
  <div className="flex flex-wrap items-center gap-2">
    <span className="inline-flex items-center rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 font-mono text-[11px] font-medium text-sky-300">
              Screen
            </span>
            <span className="inline-flex items-center rounded-full border border-slate-700 bg-slate-800/90 px-2.5 py-0.5 font-mono text-[11px] text-slate-200">
              020 · MI &amp; Lasso Feature Attribution
            </span>
  </div>
  <span className={`inline-flex items-center rounded-full border ${statusClass} px-2.5 py-0.5 font-mono text-[11px] font-medium`}>
            {statusLabel}
          </span>
</div>
          <p className="text-xs text-slate-400">
            {filtered.length} / {features.length} features · Block-perm 95% ceiling:{" "}
            <span className="font-mono text-amber-300">{ceiling.toFixed(4)} nats</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {VERDICTS.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setVerdictFilter(v)}
              className={`rounded px-2.5 py-1 text-xs font-medium ${
                verdictFilter === v ? "bg-sky-500 text-slate-950" : "bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              {v}
            </button>
          ))}
          <label className="ml-2 flex items-center gap-1.5 text-xs text-slate-300">
            <input type="checkbox" checked={bhOnly} onChange={(e) => setBhOnly(e.target.checked)} />
            BH-FDR pass only
          </label>
        </div>
      </div>

      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={filtered.slice(0, 16)}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis dataKey="feature" tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <YAxis tick={{ fill: "#94a3b8", fontSize: 11 }} />
            <Tooltip />
            {ceiling > 0 && <ReferenceLine y={ceiling} stroke="#f59e0b" strokeDasharray="4 4" />}
            <Bar dataKey="mi_nats" fill="#38bdf8" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id} className="border-b border-slate-800 text-slate-400">
                {hg.headers.map((header) => (
                  <th
                    key={header.id}
                    onClick={header.column.getToggleSortingHandler()}
                    className="cursor-pointer px-2.5 py-2 font-medium hover:text-slate-100"
                  >
                    {flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id} className="border-b border-slate-800/60 text-slate-200">
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-2.5 py-2 font-mono">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
