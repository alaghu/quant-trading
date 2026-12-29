import { GateDecisionCards } from "@/components/GateDecisionCards";
import { GateAuditPanel } from "@/components/GateAuditPanel";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DecisionHeader } from "@/components/DecisionHeader";
import { AttributionTable } from "@/components/AttributionTable";
import { getRunDetail } from "@/lib/scan-store";

export const dynamic = "force-dynamic";

export default async function RunDetailPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = await params;
  const { source, detail } = getRunDetail(runId);
  if (!detail) notFound();

  return (
      <>
      <GateAuditPanel enrichment={detail.enrichment} lockboxDate={detail.lockbox_date} />
      <GateDecisionCards enrichment={detail.enrichment} targetSymbol={detail.target_symbol} />
    <main className="mx-auto max-w-7xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/" className="text-xs text-sky-400 hover:underline">
            ← Back to Run Feed
          </Link>
          <h1 className="mt-1 font-mono text-lg font-bold">{detail.run_id}</h1>
          <p className="text-xs text-slate-400">
            {detail.target_symbol} · {detail.target_mode} · {detail.source_tag} · source={source}
          </p>
        </div>
        <a
          href={`/api/handoff/${detail.run_id}`}
          className="rounded bg-emerald-500/20 px-3 py-1.5 font-mono text-xs text-emerald-300 ring-1 ring-emerald-500/40"
        >
          Download Jupyter Handoff JSON
        </a>
      </div>

      <DecisionHeader
        checks={detail.checks}
        lockboxDate={detail.lockbox_date}
        elapsedSec={detail.elapsed_sec}
      />

      <AttributionTable features={detail.features} />
    </main>
      </>
  );
}
