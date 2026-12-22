import { NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { getSessionUser } from "@/lib/auth-server";
import { todayISO } from "@/lib/format";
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

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const limit = await rateLimit(`review:${user.id}`, 10, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const bookingId = text(body.bookingId);
  const title = text(body.title).slice(0, 120);
  const reviewBody = text(body.body).slice(0, 2000);
  const score = Math.round(Number(body.score));

  if (!UUID.test(bookingId)) {
    return NextResponse.json({ error: "invalid_booking" }, { status: 400 });
  }
  if (!Number.isFinite(score) || score < 1 || score > 10) {
    return NextResponse.json({ error: "invalid_score" }, { status: 400 });
  }
  if (title.length < 3 || reviewBody.length < 10) {
    return NextResponse.json({ error: "invalid_content" }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      const rows = await client.query<{
        id: string;
        user_id: string | null;
        hotel_id: string;
        check_out: string;
        status: string;
        has_stay: boolean;
      }>(
        `select id, user_id, hotel_id, check_out::text as check_out, status,
                exists (select 1 from booking_items i where i.booking_id = b.id
                        and i.item_type = 'ROOM' and i.status in ('CONFIRMED', 'COMPLETED')) as has_stay
         from bookings b where id = $1 for update`,
        [bookingId],
      );
      const booking = rows.rows[0];
      if (!booking) throw new ReviewError("booking_not_found", 404);
      if (booking.user_id !== user.id) throw new ReviewError("forbidden", 403);
      if (!booking.has_stay || !["confirmed", "completed", "partially_cancelled"].includes(booking.status)) {
        throw new ReviewError("booking_not_eligible", 409);
      }
      if (booking.check_out > todayISO()) {
        throw new ReviewError("stay_not_finished", 409);
      }

      const existing = await client.query(
        "select id from reviews where booking_id = $1 limit 1",
        [bookingId],
      );
      if (existing.rows[0]) throw new ReviewError("already_reviewed", 409);

      const review = await client.query<{ id: string }>(
        `insert into reviews
          (hotel_id, author, country, score, title, body, stay_date, user_id, booking_id)
         values ($1, $2, 'Việt Nam', $3, $4, $5, $6::date, $7, $8)
         returning id`,
        [booking.hotel_id, user.fullName, score, title, reviewBody, booking.check_out, user.id, bookingId],
      );

      const stats = await client.query<{ count: number; rating: string | null }>(
        `select count(*)::int as count, round(avg(score), 1)::text as rating
         from reviews where hotel_id = $1 and hidden = false`,
        [booking.hotel_id],
      );
      await client.query(
        "update hotels set review_count = $2, rating = coalesce($3::numeric, 0) where id = $1",
        [booking.hotel_id, stats.rows[0]?.count ?? 0, stats.rows[0]?.rating ?? null],
      );
      await client.query(
        `insert into booking_events (booking_id, event_type, actor_id, metadata)
         values ($1, 'reviewed', $2, $3::jsonb)`,
        [bookingId, user.id, JSON.stringify({ reviewId: review.rows[0].id, score })],
      );

      return { reviewId: review.rows[0].id };
    });

    return NextResponse.json({ review: result }, { status: 201 });
  } catch (error) {
    if (error instanceof ReviewError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    if ((error as { code?: string }).code === "23505") {
      return NextResponse.json({ error: "already_reviewed" }, { status: 409 });
    }
    console.error("[api/reviews] failed:", error);
    return NextResponse.json({ error: "review_failed" }, { status: 500 });
  }
}
