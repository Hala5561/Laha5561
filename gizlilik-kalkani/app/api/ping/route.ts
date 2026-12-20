import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    { ok: true, t: Date.now() },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
