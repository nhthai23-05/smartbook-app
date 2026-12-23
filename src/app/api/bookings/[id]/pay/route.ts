import { NextResponse } from "next/server";
import { getGuestCheckoutHash, getSessionUser } from "@/lib/auth-server";
import { BookingError } from "@/lib/booking";
import { PaymentError } from "@/lib/payments";
import { createPaymentSession } from "@/lib/payments/service";
import { clientIp, originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// UC-03: opens a payment session for a held booking and returns the gateway URL.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const user = await getSessionUser();
  const guestHash = await getGuestCheckoutHash();
  if (!user && !guestHash) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const limit = await rateLimit(`pay:${user?.id ?? clientIp(request)}`, 30, 10 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid_booking_id" }, { status: 400 });

  try {
    const session = await createPaymentSession({ bookingId: id, userId: user?.id ?? null, guestHash, ip: clientIp(request) });
    return NextResponse.json({ payment: session });
  } catch (error) {
    if (error instanceof BookingError || error instanceof PaymentError) {
      return NextResponse.json({ error: error.code, ...error.details }, { status: error.status });
    }
    console.error("[api/bookings/pay] failed:", error);
    return NextResponse.json({ error: "payment_failed" }, { status: 500 });
  }
}
