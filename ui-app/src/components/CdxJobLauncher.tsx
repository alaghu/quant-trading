"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

interface JobRecord {
  job_id: string;
  status: "RUNNING" | "COMPLETED" | "FAILED" | string;
  target: string;
  mode: string;
  source: string;
  started_at?: string;
  run_id?: string | null;
  exit_code?: number | null;
}

const MODES = [
  "next_day_ret",
  "next_day_abs_ret",
  "same_day_hedge",
  "staircase",
] as const;

export function CdxJobLauncher() {
  const router = useRouter();
  const [target, setTarget] = useState("QQQ");
  const [mode, setMode] = useState<string>("next_day_ret");
  const [submitting, setSubmitting] = useState(false);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function fetchJobs() {
    try {
      const res = await fetch("/api/cdx/jobs", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { jobs?: JobRecord[] };
      const list = Array.isArray(data.jobs) ? data.jobs : [];
      setJobs(list);
      return list;
    } catch {
      return [];
    }
  }

  useEffect(() => {
    let active = true;
    let seenCompleted = false;

    const tick = async () => {
      const list = (await fetchJobs()) ?? [];
      if (!active) return;
      const hasRunning = list.some((j) => j.status === "RUNNING");
      const hasNewRun = list.some((j) => j.status === "COMPLETED" && Boolean(j.run_id));
      if (hasNewRun && !seenCompleted) {
        seenCompleted = true;
        router.refresh();
      }
      if (!hasRunning) return;
    };

    tick();
    const id = window.setInterval(tick, 4000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, [router]);

  async function onDispatch(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/cdx/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, mode, source: "manual" }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setError(err.error ?? `Dispatch failed (${res.status})`);
        return;
      }
      await fetchJobs();
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  const activeJobs = jobs.filter((j) => j.status === "RUNNING");

  return (
    <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
      <form onSubmit={onDispatch} className="flex flex-wrap items-center gap-2">
        <input
          value={target}
          onChange={(e) => setTarget(e.target.value.toUpperCase())}
          placeholder="QQQ"
          className="w-28 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
        />
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
        >
          {MODES.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={submitting}
          className="rounded bg-sky-500 px-3 py-1.5 text-xs font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-50"
        >
          {submitting ? "Dispatching…" : "Run Discovery (DB)"}
        </button>
        {error && <span className="text-xs text-rose-400">{error}</span>}
      </form>

      {activeJobs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {activeJobs.map((j) => (
            <span
              key={j.job_id}
              className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 font-mono text-[11px] text-amber-300"
            >
              RUNNING · {j.target} ({j.mode})
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
