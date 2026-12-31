"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getExpandedRowModel,
  getFilteredRowModel,
  getGroupedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ExpandedState,
  type GroupingState,
  type SortingState,
} from "@tanstack/react-table";
import type { RunSummary } from "@/types/pattern-scan";

interface StructureRow {
  runId: string;
  ts4: string;
  tsSort: string;
  symbol: string;
  mode: string;
  structCodes: string;
  decisions: string;
  hasFailure: boolean;
  lpNs: string;
  lpNum: number;
}

type DecisionFilter = "all" | "failures" | "ok_only";
type GroupMode = "none" | "symbol" | "mode";

const RUN_RE = /^(\d{8}T\d{6})Z_[A-Za-z0-9._-]+_(.+?)_([0-9a-fA-F]{4,8})$/;

function parseRunRow(run: RunSummary): StructureRow {
  const rid = run.run_id || "";
  const match = RUN_RE.exec(rid);
  const tsFull = match?.[1] ?? "";
  const ts4 = tsFull ? tsFull.slice(-4) : "----";

  const symbol = run.target_symbol || "—";
  const mode = run.target_mode || match?.[2] || "—";

  const structChecks = (run.checks ?? []).filter(
    (c) => String(c.gate_tier || "").toUpperCase() === "STRUCTURE"
  );

  const codes = structChecks.map((c) => c.pattern_code || "NONE").join(",") || "NONE";
  const decParts = structChecks.map((c) => {
    const d = String(c.decision || "");
    return d.toLowerCase().startsWith("proceed") ? "OK" : d || "N/A";
  });
  const decisions = decParts.join(",") || "N/A";
  const hasFailure = decParts.some((d) => d !== "OK");

  const mpBits: string[] = [];
  let maxLp = -1;

  for (const c of structChecks) {
    const mp = c.metrics_parsed as Record<string, unknown> | undefined;
    const lp = mp?.lambda_plus;
    const ns = mp?.n_signal;
    if (lp !== undefined || ns !== undefined) {
      const lpNum = typeof lp === "number" ? lp : Number(lp);
      if (Number.isFinite(lpNum) && lpNum > maxLp) maxLp = lpNum;
      const lpStr = Number.isFinite(lpNum) ? lpNum.toFixed(2) : String(lp ?? "—");
      mpBits.push(`${c.pattern_code}:${lpStr}/${ns ?? "—"}`);
    }
  }

  return {
    runId: rid,
    ts4,
    tsSort: run.run_ts_utc || tsFull || rid,
    symbol,
    mode,
    structCodes: codes,
    decisions,
    hasFailure,
    lpNs: mpBits.join(";") || "-",
    lpNum: maxLp,
  };
}

export function CdxStructureTable({ runs }: { runs: RunSummary[] }) {
  const [query, setQuery] = useState("");
  const [symbolFilter, setSymbolFilter] = useState<string>("ALL");
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>("all");
  const [groupMode, setGroupMode] = useState<GroupMode>("none");
  const [sorting, setSorting] = useState<SortingState>([{ id: "ts4", desc: true }]);
  const [expanded, setExpanded] = useState<ExpandedState>(true);

  const allRows = useMemo(() => runs.map(parseRunRow), [runs]);

  const symbols = useMemo(() => {
    const set = new Set(allRows.map((r) => r.symbol));
    return ["ALL", ...Array.from(set).sort()];
  }, [allRows]);

  const filteredData = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allRows.filter((row) => {
      if (symbolFilter !== "ALL" && row.symbol !== symbolFilter) return false;
      if (decisionFilter === "failures" && !row.hasFailure) return false;
      if (decisionFilter === "ok_only" && row.hasFailure) return false;
      if (!q) return true;
      return (
        row.ts4.toLowerCase().includes(q) ||
        row.symbol.toLowerCase().includes(q) ||
        row.mode.toLowerCase().includes(q) ||
        row.structCodes.toLowerCase().includes(q) ||
        row.decisions.toLowerCase().includes(q)
      );
    });
  }, [allRows, query, symbolFilter, decisionFilter]);

  const grouping: GroupingState = useMemo(
    () => (groupMode === "none" ? [] : [groupMode]),
    [groupMode]
  );

  const columns = useMemo<ColumnDef<StructureRow>[]>(
    () => [
      {
        accessorKey: "ts4",
        header: "ts4",
        sortingFn: (a, b) => a.original.tsSort.localeCompare(b.original.tsSort),
        cell: (info) => <span className="text-slate-200">{info.getValue<string>()}</span>,
      },
      {
        accessorKey: "symbol",
        header: "sym",
        cell: (info) => <span className="text-sky-300">{info.getValue<string>()}</span>,
      },
      {
        accessorKey: "mode",
        header: "mode",
        cell: (info) => <span className="text-slate-200">{info.getValue<string>()}</span>,
      },
      {
        accessorKey: "structCodes",
        header: "struct",
        cell: (info) => <span className="text-slate-300">{info.getValue<string>()}</span>,
      },
      {
        accessorKey: "decisions",
        header: "dec",
        cell: ({ row }) => {
          const r = row.original;
          return (
            <span
              className={`rounded border px-1.5 py-0.5 text-[11px] ${
                r.hasFailure
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              }`}
            >
              {r.decisions}
            </span>
          );
        },
      },
      {
        id: "lpNs",
        accessorKey: "lpNs",
        header: "lp/ns",
        sortingFn: (a, b) => a.original.lpNum - b.original.lpNum,
        cell: (info) => <span className="text-slate-300">{info.getValue<string>()}</span>,
      },
      {
        id: "audit",
        header: () => <div className="text-right">audit</div>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="text-right">
            <Link
              href={`/runs/${encodeURIComponent(row.original.runId)}`}
              className="text-sky-400 hover:underline"
            >
              Inspect →
            </Link>
          </div>
        ),
      },
    ],
    []
  );

  const table = useReactTable({
    data: filteredData,
    columns,
    state: {
      sorting,
      grouping,
      expanded,
    },
    onSortingChange: setSorting,
    onExpandedChange: setExpanded,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });

  function handleGroupChange(next: GroupMode) {
    setGroupMode(next);
    setExpanded(true);
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Structure Summary Table (1 row / run_id)
          </h2>
          <p className="font-mono text-xs text-slate-400">
            {filteredData.length} / {allRows.length} runs · TanStack Table (filter, sort, group)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter ts4 / mode / code..."
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
          />

          <select
            value={symbolFilter}
            onChange={(e) => setSymbolFilter(e.target.value)}
            aria-label="Filter by symbol"
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            {symbols.map((sym) => (
              <option key={sym} value={sym}>
                sym: {sym}
              </option>
            ))}
          </select>

          <select
            value={decisionFilter}
            onChange={(e) => setDecisionFilter(e.target.value as DecisionFilter)}
            aria-label="Filter by decision"
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="all">dec: all</option>
            <option value="failures">dec: failures only</option>
            <option value="ok_only">dec: OK only</option>
          </select>

          <select
            value={groupMode}
            onChange={(e) => handleGroupChange(e.target.value as GroupMode)}
            aria-label="Group rows"
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 focus:border-sky-400 focus:outline-none"
          >
            <option value="none">group: none</option>
            <option value="symbol">group: symbol</option>
            <option value="mode">group: mode</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/70">
        <table className="w-full border-collapse text-left font-mono text-xs">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr
                key={headerGroup.id}
                className="border-b border-slate-800 bg-slate-950/70 text-slate-400"
              >
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  const arrow = sorted === "desc" ? " ↓" : sorted === "asc" ? " ↑" : "";
                  return (
                    <th key={header.id} className="px-3 py-2 font-medium">
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className={`inline-flex items-center gap-1 hover:text-sky-300 ${
                            sorted ? "text-sky-300" : ""
                          }`}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {arrow}
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-3 py-6 text-center text-slate-500">
                  No runs match the current filters.
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => {
                if (row.getIsGrouped()) {
                  return (
                    <tr
                      key={row.id}
                      onClick={row.getToggleExpandedHandler()}
                      className="cursor-pointer bg-slate-950/60 hover:bg-slate-800/60"
                    >
                      <td colSpan={columns.length} className="px-3 py-2 text-sky-300">
                        <span className="mr-2">{row.getIsExpanded() ? "▾" : "▸"}</span>
                        <span className="font-semibold">
                          {row.groupingColumnId}: {String(row.getGroupingValue(row.groupingColumnId!))}
                        </span>
                        <span className="ml-2 text-slate-400">({row.subRows.length} runs)</span>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={row.id} className="transition-colors hover:bg-slate-800/40">
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-3 py-2">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
