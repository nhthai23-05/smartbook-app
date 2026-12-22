import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth-server";
import { BookingError, cancelBookingItems, previewCancellation } from "@/lib/booking";
import { settleRefunds } from "@/lib/payments/service";
import { originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** UC-04 step 3: what the customer would get back, before they confirm. Writes nothing. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const limit = await rateLimit(`cancel-preview:${user.id}`, 120, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "invalid_booking_id" }, { status: 400 });
  }

  try {
    const preview = await previewCancellation({
      bookingId: id,
      user: { id: user.id, role: user.role },
      reason: null,
    });
    return NextResponse.json({ preview }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BookingError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/bookings/cancel] preview failed:", error);
    return NextResponse.json({ error: "preview_failed" }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const limit = await rateLimit(`cancel:${user.id}`, 20, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "invalid_booking_id" }, { status: 400 });
  }

  // The reason and the items are optional. Without items, every open item is cancelled.
  let reason = "";
  let itemIds: string[] | undefined;
  try {
    const raw = await request.text();
    const body = raw ? JSON.parse(raw) : {};
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    if ("itemIds" in body) {
      if (!Array.isArray(body.itemIds) || !body.itemIds.length ||
          body.itemIds.some((item: unknown) => typeof item !== "string" || !UUID.test(item))) {
        return NextResponse.json({ error: "invalid_item_id" }, { status: 400 });
      }
      itemIds = body.itemIds;
    }
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  try {
    const result = await cancelBookingItems({
      bookingId: id,
      user: { id: user.id, role: user.role },
      reason: reason || null,
      itemIds,
    });

    // The refund is recorded with the cancellation; sending it to the gateway can fail
    // and is retried in the background, so it never blocks the response.
    await settleRefunds(result.refundIds);

    return NextResponse.json({
      booking: {
        id: result.id,
        code: result.code,
        status: result.status,
        refundTotal: result.refund_total,
        cancelledAt: result.cancelled_at,
      },
    });
  } catch (error) {
    if (error instanceof BookingError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/bookings/cancel] failed:", error);
    return NextResponse.json({ error: "cancel_failed" }, { status: 500 });
  }
}
