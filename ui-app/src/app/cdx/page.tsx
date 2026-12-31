import { listRuns } from "@/lib/scan-store";
import { CdxReferencePanel } from "@/components/CdxReferencePanel";
import { CdxStructureTable } from "@/components/CdxStructureTable";
import { CdxLineageSwimlane } from "@/components/CdxLineageSwimlane";
import { CdxLineageFlow } from "@/components/CdxLineageFlow";
import { loadCdxLineageNodes } from "@/lib/cdx-lineage";

export const dynamic = "force-dynamic";

export default function CdxPage() {
  const { runs, source } = listRuns({ limit: 50 });
  const latest = runs[0];
  const lockboxDate = latest?.lockbox_date ?? "2026-01-01";
  const lineage = loadCdxLineageNodes();

  return (
    <main className="mx-auto max-w-6xl pl-16 space-y-6 p-6 text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-xs text-sky-400">
            CDX · STRUCTURE &amp; SCREEN STAGES ({source})
          </div>
          <h1 className="text-xl font-semibold">CDX Structure Runs</h1>
          <p className="mt-1 text-xs text-slate-400">
            Read-only 2024–2025 IS discovery runs · Lockbox sealed &lt; {lockboxDate}
          </p>
        </div>
      </header>

      <CdxReferencePanel defaultOpen lockboxDate={lockboxDate} />

      <CdxLineageFlow nodes={lineage.nodes} lockboxDate={lockboxDate} />

      <CdxLineageSwimlane nodes={lineage.nodes} lockboxDate={lockboxDate} />

      <CdxStructureTable runs={runs} />
    </main>
  );
}
