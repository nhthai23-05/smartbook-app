import { NextResponse } from "next/server";
import { HostRequestError, reviewHostRequest } from "@/lib/host-requests";
import { UUID, guard, readJson } from "@/lib/transport/api";

export const runtime = "nodejs";

/** Admin decision on a host request: { decision: "approve" | "reject", note?: string }. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guarded = await guard(request, "admin", "admin-host-request");
  if (!guarded.ok) return guarded.response;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid_request_id" }, { status: 400 });
  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  const decision = body.decision;
  if (decision !== "approve" && decision !== "reject") {
    return NextResponse.json({ error: "invalid_decision" }, { status: 400 });
  }
  try {
    const result = await reviewHostRequest(guarded.user.id, id, decision, typeof body.note === "string" ? body.note : "");
    return NextResponse.json({ request: { id, status: result.status } });
  } catch (error) {
    if (error instanceof HostRequestError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/admin/host-requests] failed:", error);
    return NextResponse.json({ error: "request_failed" }, { status: 500 });
  }
}
