import { NextResponse } from "next/server";
import { dbQuery, hasDatabase } from "@/lib/db";
import { MAX_ADVANCE_DAYS, MAX_NIGHTS, addDaysISO, parseISODate, todayISO } from "@/lib/format";
import { getGuestCheckoutHash, getSessionUser } from "@/lib/auth-server";
import { saveGuestProfile } from "@/lib/guest-profile";
import {
  type BookedRow,
  BookingError,
  MAX_GUESTS_PER_BOOKING,
  MAX_ROOMS_PER_BOOKING,
  type RequestedRoom,
  createHeldBooking,
  loadBookingItems,
  nightsBetween,
} from "@/lib/booking";
import { clientIp, originAllowed } from "@/lib/request";
import { TransportError, type RequestedRide } from "@/lib/transport";
import { loadBookedRides } from "@/lib/transport/trips";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^\S+@\S+\.\S+$/;
const IDEMPOTENCY = /^[A-Za-z0-9_-]{8,128}$/;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function integer(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

/** Car transfers of the booking (UC-05). */
function requestedRides(body: Record<string, unknown>): RequestedRide[] | null {
  if (body.rides === undefined) return [];
  if (!Array.isArray(body.rides)) return null;
  return body.rides.map((ride) => {
    const entry = (ride ?? {}) as Record<string, unknown>;
    return {
      routeFareId: text(entry.routeFareId),
      pickupTime: text(entry.pickupTime),
      passengers: integer(entry.passengers, 0),
      luggage: integer(entry.luggage, 0),
      landingTime: text(entry.landingTime) || null,
      pickupAddress: text(entry.pickupAddress).slice(0, 300) || null,
    };
  });
}

/** One room type with `rooms`, or several room types in `items`; none for a transfer only. */
function requestedRooms(body: Record<string, unknown>, hasRides: boolean): RequestedRoom[] | null {
  if (hasRides && !Array.isArray(body.items) && !body.roomTypeId) return [];
  if (Array.isArray(body.items)) {
    const rooms = body.items.map((item) => {
      const entry = (item ?? {}) as Record<string, unknown>;
      return { roomTypeId: text(entry.roomTypeId), quantity: integer(entry.quantity, 0) };
    });
    return rooms.length || hasRides ? rooms : null;
  }
  return [{ roomTypeId: text(body.roomTypeId), quantity: integer(body.rooms, 0) }];
}

async function bookingResponse(row: BookedRow, duplicate: boolean) {
  const [items, rides] = await Promise.all([loadBookingItems(row.id), loadBookedRides(row.id)]);
  return {
    booking: {
      id: row.id,
      code: row.code,
      nights: row.nights,
      roomTotal: row.room_total,
      taxTotal: row.tax_total,
      total: row.total,
      currency: "VND",
      status: row.status,
      checkIn: row.check_in,
      checkOut: row.check_out,
      rooms: row.rooms,
      expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
      items,
      rides,
    },
    duplicate,
  };
}

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  const limit = await rateLimit(`booking:${clientIp(request)}`, 20, 10 * 60 * 1000);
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

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  // Do not silently turn an expired account checkout into an anonymous order.
  const guestHash = body.asGuest === true ? await getGuestCheckoutHash() : null;
  const user = body.asGuest === true ? null : await getSessionUser();
  if (!user && !guestHash) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const hotelId = text(body.hotelId);
  const checkIn = text(body.checkIn);
  const checkOut = text(body.checkOut);
  const guestName = text(body.guestName);
  const guestEmail = text(body.guestEmail).toLowerCase();
  const guestPhone = text(body.guestPhone);
  const specialRequests = text(body.requests).slice(0, 1000);
  const arrivalTime = text(body.arrivalTime).slice(0, 50);
  const rides = requestedRides(body);
  const rooms = requestedRooms(body, Boolean(rides?.length));
  const guests = rooms?.length || !rides?.length
    ? integer(body.guests, 0)
    : Math.max(...rides.map((ride) => ride.passengers));
  const nights = nightsBetween(checkIn, checkOut);
  const key = text(request.headers.get("idempotency-key") ?? body.idempotencyKey);
  if (guestHash && !rooms?.length) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (!UUID.test(hotelId) || !rooms || !rides || rooms.some((room) => !UUID.test(room.roomTypeId))) {
    return NextResponse.json({ error: "invalid_hotel_or_room" }, { status: 400 });
  }
  if (rides.some((ride) => !UUID.test(ride.routeFareId))) {
    return NextResponse.json({ error: "invalid_route" }, { status: 400 });
  }
  if (!rooms.length && !rides.length) {
    return NextResponse.json({ error: "invalid_occupancy" }, { status: 400 });
  }
  const totalRooms = rooms.reduce((sum, room) => sum + room.quantity, 0);
  if (rooms.length) {
    if (!parseISODate(checkIn) || !parseISODate(checkOut) || nights < 1 || nights > MAX_NIGHTS) {
      return NextResponse.json({ error: "invalid_dates" }, { status: 400 });
    }
    if (checkIn < todayISO()) {
      return NextResponse.json({ error: "past_check_in" }, { status: 400 });
    }
    if (checkIn > addDaysISO(todayISO(), MAX_ADVANCE_DAYS)) {
      return NextResponse.json({ error: "too_far_in_advance" }, { status: 400 });
    }
    if (
      rooms.some((room) => room.quantity < 1) ||
      totalRooms < 1 || totalRooms > MAX_ROOMS_PER_BOOKING ||
      guests < 1 || guests > MAX_GUESTS_PER_BOOKING
    ) {
      return NextResponse.json({ error: "invalid_occupancy" }, { status: 400 });
    }
  }
  if (guestName.length < 2 || guestName.length > 120) {
    return NextResponse.json({ error: "invalid_guest_name" }, { status: 400 });
  }
  if (!EMAIL.test(guestEmail)) {
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  }
  if ((key || guestHash) && !IDEMPOTENCY.test(key)) {
    return NextResponse.json({ error: "invalid_idempotency_key" }, { status: 400 });
  }

  // The unique key is global. Scope guest retries to the issuing browser.
  const idempotencyKey = guestHash ? `guest:${guestHash}:${key}` : key;
  const userId = user?.id ?? null;
  if (!hasDatabase()) {
    return NextResponse.json({ error: "database_unavailable" }, { status: 503 });
  }

  try {
    const result = await createHeldBooking({
      userId,
      guestHash,
      hotelId,
      rooms,
      rides,
      checkIn,
      checkOut,
      guests,
      guest: {
        name: guestName,
        email: guestEmail,
        phone: guestPhone || null,
        requests: specialRequests || null,
        arrivalTime: arrivalTime || null,
      },
      idempotencyKey: idempotencyKey || null,
    });

    // BR-10: only a guest who ticked the consent box has the details kept.
    if (user && body.saveProfile === true && !result.duplicate) {
      await saveGuestProfile(user.id, { fullName: guestName, email: guestEmail, phone: guestPhone }).catch((error) => {
        console.error("[api/bookings] saving the guest profile failed:", error);
      });
    }

    return NextResponse.json(await bookingResponse(result.row, result.duplicate), {
      status: result.duplicate ? 200 : 201,
    });
  } catch (error) {
    if (error instanceof TransportError) {
      return NextResponse.json({ error: error.code, ...error.details }, { status: error.status });
    }
    if (error instanceof BookingError) {
      return NextResponse.json(
        { error: error.code, ...error.details },
        { status: error.status },
      );
    }

    if ((error as { code?: string }).code === "23505" && idempotencyKey) {
      const existing = await dbQuery<BookedRow>(
        `select id, code, nights, room_total, tax_total, total, status,
                check_in::text as check_in, check_out::text as check_out, rooms, expires_at
         from bookings
         where user_id is not distinct from $1 and idempotency_key = $2
           and (user_id is not null or created_at > now() - interval '24 hours') limit 1`,
        [userId, idempotencyKey],
      );
      if (existing[0]) return NextResponse.json(await bookingResponse(existing[0], true));
      return NextResponse.json({ error: "idempotency_conflict" }, { status: 409 });
    }

    console.error("[api/bookings] insert failed:", error);
    return NextResponse.json({ error: "booking_failed" }, { status: 500 });
  }
}
