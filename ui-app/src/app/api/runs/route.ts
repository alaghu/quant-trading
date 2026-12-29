import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listRuns } from "@/lib/scan-store";

export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  run_date_pt: z.string().trim().optional(),
  source_tag: z.string().trim().optional(),
  target_symbol: z.string().trim().optional(),
  target_mode: z.string().trim().optional(),
  pattern_code: z.string().trim().optional(),
  decision: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export async function GET(req: NextRequest) {
  const parsed = QuerySchema.safeParse(
    Object.fromEntries(req.nextUrl.searchParams.entries())
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid query parameters", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  try {
    return NextResponse.json(listRuns(parsed.data));
  } catch (err) {
    return NextResponse.json(
      { error: "Failed to read pattern scan runs", message: String(err) },
      { status: 500 }
    );
  }
}
