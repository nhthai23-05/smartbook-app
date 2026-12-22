import { NextResponse } from "next/server";
import { hasDatabase } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { clientIp } from "@/lib/request";
import { transferOptions, MAX_RIDE_LUGGAGE, MAX_RIDE_PASSENGERS } from "@/lib/transport";
import { UUID } from "@/lib/transport/api";

export const runtime = "nodejs";

/** UC-05 step 2: vehicle types and fixed prices for a property's area. */
export async function GET(request: Request) {
  const limit = await rateLimit(`transfer-options:${clientIp(request)}`, 60, 10 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(limit.retryAfter) } });
  }
  const url = new URL(request.url);
  const hotelId = url.searchParams.get("hotelId") ?? "";
  const passengers = Number(url.searchParams.get("passengers") ?? 1);
  const luggage = Number(url.searchParams.get("luggage") ?? 0);
  if (!UUID.test(hotelId)) return NextResponse.json({ error: "invalid_hotel" }, { status: 400 });
  if (
    !Number.isInteger(passengers) || passengers < 1 || passengers > MAX_RIDE_PASSENGERS ||
    !Number.isInteger(luggage) || luggage < 0 || luggage > MAX_RIDE_LUGGAGE
  ) {
    return NextResponse.json({ error: "invalid_ride_occupancy" }, { status: 400 });
  }
  if (!hasDatabase()) return NextResponse.json({ error: "database_unavailable" }, { status: 503 });
  try {
    return NextResponse.json(await transferOptions(hotelId, passengers, luggage));
  } catch (error) {
    console.error("[api/transfers/options] failed:", error);
    return NextResponse.json({ error: "request_failed" }, { status: 500 });
  }
}
