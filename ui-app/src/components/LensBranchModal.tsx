"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

export interface HandoffDiffRow {
  key: string;
  prior: string | null;
  current: string | null;
  changed: boolean;
}

export interface HandoffCheckPayload {
  pattern_code: string;
  pattern_name: string;
  gate_tier: string;
  decision: string;
  next_spec_raw: string;
  next_scope: string | null;
  next_assets: string | null;
  next_time_axis: string | null;
  next_params: string | null;
  prior_next_params: string | null;
  params_diff: HandoffDiffRow[];
}

export interface HandoffResponsePayload {
  handoff: {
    schema_version: string;
    run_id: string;
    prior_run_id: string | null;
    target_symbol: string;
    target_mode: string;
    lockbox_date: string;
    checks: HandoffCheckPayload[];
  };
  jupyter_snippet: string;
}

interface LensPreset {
  id: string;
  label: string;
  scope: "same_universe" | "new_universe";
  target: string;
  mode: string;
  assets: string;
  next01: string;
  next02: string;
  params: string;
}

const LENS_PRESETS: LensPreset[] = [
  {
    id: "on_id_split",
    label: "Overnight vs. Intraday (N=44)",
    scope: "same_universe",
    target: "QQQ",
    mode: "overnight_vs_intraday",
    assets: "macro_universe_1d.parquet",
    next01: "split=overnight_vs_intraday;lambda_plus_check=true",
    next02: "target=QQQ;mode=next_day_abs_ret;k=15",
    params: "split=overnight_vs_intraday;block_len=10",
  },
  {
    id: "mag_vol",
    label: "Magnitude / Vol (abs_ret_log1p)",
    scope: "same_universe",
    target: "UUP",
    mode: "abs_ret_log1p",
    assets: "macro_universe_1d.parquet",
    next01: "mode=abs_ret_log1p;qcut=5;block_boot=2000",
    next02: "condition_on=06_01_regime;twin_check=true",
    params: "qcut=5;block_len=10;twin_flag=0.70",
  },
  {
    id: "cluster_rep",
    label: "Cluster-Rep Rotation (TLT/GLD/IWM)",
    scope: "new_universe",
    target: "TLT",
    mode: "cluster_rep_rotation",
    assets: "TLT,GLD,IWM,BREADTH_10D",
    next01: "clan_reps=TLT,GLD,IWM;m=0_structure",
    next02: "spread_check=TLT_IEF;kappa_audit=true",
    params: "reps=TLT,GLD,IWM;abs_corr_flag=0.70",
  },
  {
    id: "regime_06_01",
    label: "Regime / Entropy (06_01 Queue)",
    scope: "new_universe",
    target: "QQQ",
    mode: "hmm_entropy_regime",
    assets: "macro_universe_1d.parquet",
    next01: "track=06_01_hmm_entropy_regimes_eq_QUEUED.ipynb",
    next02: "causal_state_export=true;m=0",
    params: "n_states=3;entropy_window=20;lockbox_max=2025-12-31",
  },
];

function parseMap(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of raw.split(/[;,|]/).map((s) => s.trim()).filter(Boolean)) {
    const [k, ...rest] = part.split("=");
    if (k && rest.length > 0) out[k.trim()] = rest.join("=").trim();
  }
  return out;
}

export function LensBranchModal({
  runId,
  open,
  onClose,
  defaultFresh = false,
}: {
  runId: string;
  defaultFresh?: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const [payload, setPayload] = useState<HandoffResponsePayload | null>(null);
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [freshDiscovery, setFreshDiscovery] = useState(Boolean(defaultFresh));
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [dispatchResult, setDispatchResult] = useState<Record<string, unknown> | null>(null);
  const [idxJob, setIdxJob] = useState<{ job_id: string; status: string; dashboard_url?: string } | null>(null);

  const [presetId, setPresetId] = useState<string>(LENS_PRESETS[3].id);
  const [modeMap, setModeMap] = useState<Record<string, { stage_code: string; gate_tier: string; implemented: boolean }>>({});
  useEffect(() => {
    let active = true;
    fetch("/api/cdx/modes")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.modes) return;
        const next: Record<string, { stage_code: string; gate_tier: string; implemented: boolean }> = {};
        for (const m of data.modes) {
          next[m.mode] = { stage_code: m.stage_code, gate_tier: m.gate_tier, implemented: Boolean(m.implemented) };
        }
        setModeMap(next);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const [scope, setScope] = useState<"same_universe" | "new_universe">("new_universe");
  const [target, setTarget] = useState("QQQ");
  const [mode, setMode] = useState("hmm_entropy_regime");
  const [assets, setAssets] = useState("macro_universe_1d.parquet");
  const [next01, setNext01] = useState(LENS_PRESETS[3].next01);
  const [next02, setNext02] = useState(LENS_PRESETS[3].next02);
  const [params, setParams] = useState(LENS_PRESETS[3].params);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    setFreshDiscovery(Boolean(defaultFresh));
    fetch(`/api/handoff/${encodeURIComponent(runId)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as HandoffResponsePayload;
      })
      .then((data) => {
        if (active) setPayload(data);
      })
      .catch((err: unknown) => {
        if (active) setError(String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, runId]);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const p = LENS_PRESETS.find((item) => item.id === id);
    if (!p) return;
    setScope(p.scope);
    setTarget(p.target);
    setMode(p.mode);
    setAssets(p.assets);
    setNext01(p.next01);
    setNext02(p.next02);
    setParams(p.params);
  };

  const lockboxDate = payload?.handoff?.lockbox_date ?? "2026-01-01";

  const previewDiff = useMemo<HandoffDiffRow[]>(() => {
    const baseCheck = payload?.handoff?.checks?.[0];
    const priorMap = parseMap(baseCheck?.next_params ?? "");
    const nextMap = parseMap(params);
    const keys = Array.from(new Set([...Object.keys(priorMap), ...Object.keys(nextMap)])).sort();
    return keys.map((key) => ({
      key,
      prior: priorMap[key] ?? null,
      current: nextMap[key] ?? null,
      changed: (priorMap[key] ?? null) !== (nextMap[key] ?? null),
    }));
  }, [payload, params]);

  const cliCommand = useMemo(
    () =>
      [
        ".venv/bin/python scripts/pattern_scan.py",
        `--target ${target}`,
        `--mode ${mode}`,
        `--lockbox-date ${lockboxDate}`,
        `--next-01 "${next01}"`,
        `--next-02 "${next02}"`,
      ].join(" "),
    [target, mode, lockboxDate, next01, next02]
  );

  const handleCopyCli = async () => {
    await navigator.clipboard.writeText(cliCommand);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadJson = () => {
    if (!payload) return;
    const branched = {
      ...(payload?.handoff ?? {}),
      branch_from_run_id: payload?.handoff?.run_id,
      lens_override: { scope, target, mode, assets, params, next_01: next01, next_02: next02 },
      params_diff: previewDiff,
      cli_command: cliCommand,
    };
    const blob = new Blob([JSON.stringify(branched, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `handoff_${runId}_${presetId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!open) return null;

  async function handleRunInCdx() {
    setDispatching(true);
    setDispatchError(null);
    try {
      const res = await fetch("/api/cdx/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: "QQQ",
          mode: "overnight_vs_intraday",
          lockboxDate: "2026-01-01",
          freshDiscovery,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDispatchError(data?.error ?? "Dispatch failed");
      } else {
        setDispatchResult(data);
        router.refresh();
        const job = data?.job ?? data;
        if (job?.job_id) {
          setIdxJob({ job_id: String(job.job_id), status: String(job.status ?? "QUEUED"), dashboard_url: job.dashboard_url ? String(job.dashboard_url) : "/cdx" });
        } else {
          setDispatchError(`Unexpected /api/cdx/jobs response: ${JSON.stringify(data).slice(0, 140)}`);
        }
      }
    } catch (e) {
      setDispatchError(String(e));
    } finally {
      setDispatching(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-5 text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFreshDiscovery((v) => !v)}
                aria-pressed={freshDiscovery}
                className={`rounded border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                  freshDiscovery
                    ? "border-emerald-400 bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/50"
                    : "border-amber-400/70 bg-amber-500/15 text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/25"
                }`}
              >
                {freshDiscovery ? "Fresh Discovery (seed: null)" : "Branched Lineage (click for Fresh)"}
              </button>
              <h2 className="text-base font-semibold">Branch Lens · Bidirectional Handoff</h2>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300 ring-1 ring-emerald-500/30">
                IS/OOS &lt; {lockboxDate}
              </span>
            </div>
            <p className="mt-0.5 font-mono text-xs text-slate-400">{freshDiscovery ? "Isolated IS-Only Run (seed: null · dispatches via /api/cdx/jobs → SQLite)" : `Source run: ${runId}`}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Close
          </button>
        </div>

        {loading && <p className="py-6 text-xs text-slate-400">Loading handoff lineage…</p>}
        {error && (
          <p className="mt-3 rounded border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200">
            Failed to load handoff: {error}
          </p>
        )}

        <div className="mt-4 space-y-4 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">Scope:</span>
            {(["same_universe", "new_universe"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={`rounded-md border px-2.5 py-1 font-mono ${
                  scope === s
                    ? "border-sky-500 bg-sky-500/15 text-sky-200"
                    : "border-slate-700 bg-slate-950 text-slate-400"
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-slate-400">Lens Preset</span>
              <select
                value={presetId}
                onChange={(e) => applyPreset(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
              >
                {LENS_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Target</span>
              <input
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Mode</span>
              <input
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Assets / Pod</span>
              <input
                value={assets}
                onChange={(e) => setAssets(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">--next-01</span>
              <input
                value={next01}
                onChange={(e) => setNext01(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">--next-02</span>
              <input
                value={next02}
                onChange={(e) => setNext02(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-slate-400">Draft params (for diff preview)</span>
            <input
              value={params}
              onChange={(e) => setParams(e.target.value)}
              className="w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-slate-100"
            />
          </label>

          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="mb-2 font-mono text-[11px] text-slate-400">params_diff preview</div>
            <div className="space-y-1 font-mono text-[11px]">
              {previewDiff.map((row) => (
                <div
                  key={row.key}
                  className={`flex items-center justify-between rounded px-2 py-1 ${
                    row.changed ? "bg-amber-500/10 text-amber-200" : "text-slate-400"
                  }`}
                >
                  <span>{row.key}</span>
                  <span>
                    {row.prior ?? "—"} → <strong>{row.current ?? "—"}</strong>
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-sky-300">CLI Branch Command</span>
              <button
                type="button"
                onClick={handleCopyCli}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-200 hover:border-sky-500/50"
              >
                {copied ? "Copied" : "Copy CLI"}
              </button>
            </div>
            <pre className="mt-2 overflow-x-auto font-mono text-[11px] text-slate-300">
              {cliCommand}
            </pre>
          </div>

          {dispatchError && (
          <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-200">
            {dispatchError}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleRunInCdx}
              disabled={dispatching || Boolean(idxJob)}
              className="rounded border border-emerald-400/50 bg-emerald-500/20 px-3 py-1.5 font-mono text-xs text-emerald-100 hover:bg-emerald-500/30 disabled:opacity-50"
            >
              {dispatching ? "Starting CDX Run..." : idxJob ? `CDX Queued (DB) (${idxJob.status})` : "Run Discovery (DB)"}
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              disabled={!payload?.handoff}
              className="rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40"
            >
              Download Branched Handoff JSON
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
