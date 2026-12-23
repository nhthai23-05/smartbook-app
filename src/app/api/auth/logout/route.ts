import { NextResponse } from "next/server";
import { destroySession } from "@/lib/auth-server";
import { originAllowed } from "@/lib/request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  await destroySession();

  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType === "application/x-www-form-urlencoded" || contentType === "multipart/form-data") {
    // Behind Railway, request.url can point to the internal Next.js server.
    return new NextResponse(null, { status: 303, headers: { Location: "/", "Cache-Control": "no-store" } });
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
