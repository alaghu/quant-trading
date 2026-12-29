import { NextRequest, NextResponse } from "next/server";
import { getRunDetail } from "@/lib/scan-store";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  const { runId } = await context.params;
  if (!runId || runId.length > 160) {
    return NextResponse.json({ error: "Invalid runId" }, { status: 400 });
  }
  try {
    const result = getRunDetail(runId);
    if (!result.detail) {
      return NextResponse.json({ error: "Run not found" }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: "Failed to read run detail", message: String(err) },
      { status: 500 }
    );
  }
}
