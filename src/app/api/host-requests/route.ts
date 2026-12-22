import { NextResponse } from "next/server";
import { HostRequestError, createHostRequest } from "@/lib/host-requests";
import { guard, readJson } from "@/lib/transport/api";

export const runtime = "nodejs";

/** A customer asks the admin for a host account, with the details the admin needs to check. */
export async function POST(request: Request) {
  const guarded = await guard(request, "customer", "host-request");
  if (!guarded.ok) return guarded.response;
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  try {
    const id = await createHostRequest(guarded.user, body);
    return NextResponse.json({ request: { id, status: "PENDING" } }, { status: 201 });
  } catch (error) {
    if (error instanceof HostRequestError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/host-requests] failed:", error);
    return NextResponse.json({ error: "request_failed" }, { status: 500 });
  }
}
