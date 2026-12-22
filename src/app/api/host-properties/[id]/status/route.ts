import { NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { getSessionUser } from "@/lib/auth-server";
import { originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class StatusError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const limit = await rateLimit(`host-status:${user.id}`, 30, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid_property_id" }, { status: 400 });

  let action = "";
  try {
    const body = (await request.json()) as Record<string, unknown>;
    action = typeof body.action === "string" ? body.action : "";
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (action !== "pause" && action !== "resume") {
    return NextResponse.json({ error: "invalid_action" }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      const rows = await client.query<{
        host_id: string;
        hotel_id: string | null;
        status: string;
        approved_at: string | null;
      }>(
        `select host_id, hotel_id, status, approved_at::text as approved_at
         from host_properties where id = $1 for update`,
        [id],
      );
      const property = rows.rows[0];
      if (!property) throw new StatusError("property_not_found", 404);
      if (property.host_id !== user.id && user.role !== "admin") {
        throw new StatusError("forbidden", 403);
      }

      if (action === "pause") {
        if (property.status !== "live") throw new StatusError("not_live", 409);
        await client.query("update host_properties set status = 'paused' where id = $1", [id]);
        if (property.hotel_id) {
          await client.query("update hotels set status = 'paused' where id = $1", [property.hotel_id]);
        }
      } else {
        if (property.status !== "paused") throw new StatusError("not_paused", 409);
        if (!property.approved_at) throw new StatusError("not_approved", 409);
        await client.query("update host_properties set status = 'live' where id = $1", [id]);
        if (property.hotel_id) {
          await client.query("update hotels set status = 'live' where id = $1", [property.hotel_id]);
        }
      }

      return { status: action === "pause" ? "paused" : "live" };
    });

    return NextResponse.json({ property: { id, status: result.status } });
  } catch (error) {
    if (error instanceof StatusError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/host-properties/:id/status] failed:", error);
    return NextResponse.json({ error: "status_failed" }, { status: 500 });
  }
}
