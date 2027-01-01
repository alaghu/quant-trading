import { NextResponse } from "next/server";
import { getReadOnlyPaperPositions } from "@/lib/paper-positions";
import { computeCurrentRFromState } from "@/lib/state-r";

export const dynamic = "force-dynamic";

export async function GET() {
  const data = await getReadOnlyPaperPositions();
  const rows = ((data.rows ?? []) as unknown as Array<Record<string, unknown>>).map((row) => {
    const account = String(row.account ?? row.accountId ?? row.account_id ?? "");
    const symbol = String(row.symbol ?? "").toUpperCase();
    const mark = Number(row.currentPrice ?? row.mark ?? NaN);
    const currentR = computeCurrentRFromState({
      account,
      symbol,
      mark: Number.isFinite(mark) ? mark : null,
    });

    return {
      ...row,
      currentR,
    };
  });

  return NextResponse.json({
    ok: true,
    updatedAt: new Date().toISOString(),
    degraded: data.degraded ?? false,
    note: data.note ?? null,
    rows,
  });
}
