"use client";

import { useState } from "react";
import { LensBranchModal } from "@/components/LensBranchModal";

export function RunBranchTrigger({
  runId,
  defaultFresh = false,
  label = "Branch Lens",
}: {
  runId: string;
  label?: string;
  defaultFresh?: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-mono text-xs text-sky-200 hover:bg-sky-500/20"
      >
        {label}
      </button>
      <LensBranchModal
          defaultFresh={defaultFresh} runId={runId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
