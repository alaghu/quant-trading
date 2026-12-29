import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPaperRunnerSnapshot } from "@/lib/paper-store";

export const dynamic = "force-dynamic";

const QuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  session_date: z.string().trim().optional(),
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
    return NextResponse.json(
      getPaperRunnerSnapshot({
        tailLimit: parsed.data.limit,
        sessionDate: parsed.data.session_date,
      })
    );
  } catch (err) {
    return NextResponse.json(
      { error: "Failed to read paper runner logs", message: String(err) },
      { status: 500 }
    );
  }
}
