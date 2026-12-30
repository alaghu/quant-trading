import { CdxReferencePanel } from "@/components/CdxReferencePanel";
import { listRuns } from "@/lib/scan-store";

export const dynamic = "force-dynamic";

export default function CdxPage() {
  const { runs } = listRuns({ limit: 1 });
  const lockboxDate = runs[0]?.lockbox_date ?? "2026-01-01";

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-6 text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="font-mono text-xs text-sky-300">CDX · CONTINUOUS DISCOVERY EXCHANGE</div>
          <h1 className="text-xl font-semibold">Structure &amp; Screen Blueprints</h1>
        </div>
      </header>

      <CdxReferencePanel defaultOpen lockboxDate={lockboxDate} />
    </main>
  );
}
