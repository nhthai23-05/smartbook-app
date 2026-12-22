import { NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { getSessionUser } from "@/lib/auth-server";
import { originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class AdminError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const limit = await rateLimit(`admin-host:${user.id}`, 120, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid_property_id" }, { status: 400 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "";
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (!["approve", "reject", "pause", "resume"].includes(action)) {
    return NextResponse.json({ error: "invalid_action" }, { status: 400 });
  }
  if (action === "reject" && reason.length < 3) {
    return NextResponse.json({ error: "reason_required" }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      const rows = await client.query<{
        id: string;
        status: string;
        hotel_id: string | null;
        approved_at: string | null;
      }>(
        `select id, status, hotel_id, approved_at::text as approved_at
         from host_properties where id = $1 for update`,
        [id],
      );
      const property = rows.rows[0];
      if (!property) throw new AdminError("property_not_found", 404);
      if (!property.hotel_id) throw new AdminError("missing_hotel", 409);

      let nextStatus: string;
      let hotelStatus: string;
      if (action === "approve") {
        if (property.status === "live") throw new AdminError("already_live", 409);
        nextStatus = "live";
        hotelStatus = "live";
        await client.query(
          `update host_properties
           set status = 'live', approved_at = now(), approved_by = $2, rejection_reason = null
           where id = $1`,
          [id, user.id],
        );
      } else if (action === "reject") {
        if (property.status === "live") throw new AdminError("pause_before_reject", 409);
        nextStatus = "rejected";
        hotelStatus = "draft";
        await client.query(
          `update host_properties
           set status = 'rejected', approved_at = null, approved_by = $2, rejection_reason = $3
           where id = $1`,
          [id, user.id, reason],
        );
      } else if (action === "pause") {
        if (property.status !== "live") throw new AdminError("not_live", 409);
        nextStatus = "paused";
        hotelStatus = "paused";
        await client.query("update host_properties set status = 'paused' where id = $1", [id]);
      } else {
        if (property.status !== "paused" || !property.approved_at) {
          throw new AdminError("not_resumable", 409);
        }
        nextStatus = "live";
        hotelStatus = "live";
        await client.query("update host_properties set status = 'live' where id = $1", [id]);
      }

      await client.query("update hotels set status = $2 where id = $1", [property.hotel_id, hotelStatus]);
      await client.query(
        `insert into admin_audit_log (actor_id, action, entity_type, entity_id, metadata)
         values ($1, $2, 'host_property', $3, $4::jsonb)`,
        [user.id, `host_property_${action}`, id, JSON.stringify({ reason: reason || null })],
      );

      return { status: nextStatus };
    });

    return NextResponse.json({ property: { id, status: result.status } });
  } catch (error) {
    if (error instanceof AdminError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/admin/host-properties/:id] failed:", error);
    return NextResponse.json({ error: "admin_action_failed" }, { status: 500 });
  }
}
