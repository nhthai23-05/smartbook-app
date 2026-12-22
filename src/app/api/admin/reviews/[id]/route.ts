import { NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { getSessionUser } from "@/lib/auth-server";
import { originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ReviewError extends Error {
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
  const admin = await getSessionUser();
  if (!admin) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (admin.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const limit = await rateLimit(`admin-review:${admin.id}`, 120, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid_review_id" }, { status: 400 });

  let hidden: boolean | null = null;
  let reason = "";
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (typeof body.hidden === "boolean") hidden = body.hidden;
    if (typeof body.reason === "string") reason = body.reason.trim().slice(0, 500);
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (hidden === null) return NextResponse.json({ error: "invalid_hidden" }, { status: 400 });

  try {
    const result = await withTransaction(async (client) => {
      const rows = await client.query<{ hotel_id: string }>(
        "select hotel_id from reviews where id = $1 for update",
        [id],
      );
      const review = rows.rows[0];
      if (!review) throw new ReviewError("review_not_found", 404);

      await client.query(
        `update reviews
         set hidden = $2, moderated_by = $3, moderated_at = now(), moderation_reason = $4
         where id = $1`,
        [id, hidden, admin.id, reason || null],
      );

      const stats = await client.query<{ count: number; rating: string | null }>(
        `select count(*)::int as count, round(avg(score), 1)::text as rating
         from reviews where hotel_id = $1 and hidden = false`,
        [review.hotel_id],
      );
      await client.query(
        "update hotels set review_count = $2, rating = coalesce($3::numeric, 0) where id = $1",
        [review.hotel_id, stats.rows[0]?.count ?? 0, stats.rows[0]?.rating ?? null],
      );

      await client.query(
        `insert into admin_audit_log (actor_id, action, entity_type, entity_id, metadata)
         values ($1, 'review_moderated', 'review', $2, $3::jsonb)`,
        [admin.id, id, JSON.stringify({ hidden, reason: reason || null })],
      );

      return { hidden, visibleReviews: stats.rows[0]?.count ?? 0 };
    });

    return NextResponse.json({ review: { id, ...result } });
  } catch (error) {
    if (error instanceof ReviewError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/admin/reviews/:id] failed:", error);
    return NextResponse.json({ error: "moderation_failed" }, { status: 500 });
  }
}
