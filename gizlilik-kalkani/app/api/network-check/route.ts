import { NextResponse } from "next/server";
import {
  allowRequest,
  detectHttps,
  extractClientIp,
  isPublicIp,
  lookupGeo,
} from "@/lib/server-network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { ip, source } = extractClientIp(request.headers);
  const limiterKey = ip ?? "anonymous";
  if (!allowRequest(limiterKey)) {
    return NextResponse.json(
      { error: "Çok fazla istek. Lütfen kısa bir süre sonra yeniden deneyin." },
      { status: 429, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { https, protocol } = detectHttps(request);
  let geo = null;
  let geoStatus: "ok" | "skipped" | "unavailable" = "skipped";

  if (ip && isPublicIp(ip)) {
    geo = await lookupGeo(ip);
    geoStatus = geo ? "ok" : "unavailable";
  }

  return NextResponse.json(
    {
      ip,
      ipSource: source,
      https,
      protocol,
      userAgent: request.headers.get("user-agent"),
      acceptLanguage: request.headers.get("accept-language"),
      geo,
      geoStatus,
      observedAt: new Date().toISOString(),
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
