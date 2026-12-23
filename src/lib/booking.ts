import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { dbQuery, withTransaction } from "./db";
import { parseISODate, todayISO } from "./format";
import { appliedPaymentFor, recordRefund } from "./payments/refunds";
import {
  LATE_PAYMENT_MIN_LEAD_MINUTES,
  type RequestedRide,
  priceRides,
  vietnamDate,
} from "./transport";
import { cancelTripsForItems, createTripRequests } from "./transport/trips";
import {
  type HoldLine,
  type HoldStore,
  HoldStoreUnavailableError,
  getHoldStore,
  nightsOf,
} from "./holds";

/** A room is held for at most 10 minutes before a payment session opens (NFR-03). */
export const HOLD_TTL_SECONDS = 600;
export const MAX_ROOMS_PER_BOOKING = 500;
export const MAX_GUESTS_PER_BOOKING = 2000;

export class BookingError extends Error {
  constructor(
    public code: string,
    public status: number,
    public details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

export type RequestedRoom = { roomTypeId: string; quantity: number };

export type GuestDetails = {
  name: string;
  email: string;
  phone: string | null;
  requests: string | null;
  arrivalTime: string | null;
};

export type BookedItem = {
  id: string;
  roomTypeId: string;
  roomName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  taxTotal: number;
  status: string;
};

export type BookedRow = {
  id: string;
  code: string;
  nights: number;
  room_total: number;
  tax_total: number;
  total: number;
  status: string;
  check_in: string;
  check_out: string;
  rooms: number;
  expires_at: string | Date | null;
  user_id?: string | null;
};

const BOOKING_COLUMNS = `id, code, nights, room_total, tax_total, total, status,
  check_in::text as check_in, check_out::text as check_out, rooms, expires_at, user_id`;

export function nightsBetween(checkIn: string, checkOut: string) {
  const start = parseISODate(checkIn)?.getTime();
  const end = parseISODate(checkOut)?.getTime();
  if (start === undefined || end === undefined || end <= start) return 0;
  return Math.round((end - start) / 86_400_000);
}

export function stayDates(checkIn: string, checkOut: string) {
  return nightsOf(checkIn, checkOut).slice(0, 31);
}

/** Cancellation policy of section 2.2.4: 100% at 48 h, 50% at 24 h, otherwise nothing. */
export function refundFor(total: number, checkIn: string, refundable: boolean, now = Date.now()) {
  const date = parseISODate(checkIn);
  return refundForStart(total, date ? Date.parse(`${checkIn}T14:00:00+07:00`) : null, refundable, now);
}

/** The same rule counted from an exact instant: the pickup time of a ride item. */
export function refundForStart(total: number, startMs: number | null, refundable: boolean, now = Date.now()) {
  if (!refundable || startMs === null) return 0;
  const hours = (startMs - now) / 3_600_000;
  if (hours >= 48) return total;
  if (hours >= 24) return Math.round(total * 0.5);
  return 0;
}

export function holds(): HoldStore {
  try {
    return getHoldStore();
  } catch (error) {
    if (error instanceof HoldStoreUnavailableError) {
      throw new BookingError("hold_store_unavailable", 503);
    }
    throw error;
  }
}

export async function guardHoldStore<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof HoldStoreUnavailableError) {
      throw new BookingError("hold_store_unavailable", 503);
    }
    throw error;
  }
}

/**
 * Rooms still free on every night, once paid bookings are counted. Nights that are
 * held but not yet paid are subtracted by the hold store, not here.
 */
export async function roomCapacities(
  client: PoolClient,
  roomTypeIds: string[],
  checkIn: string,
  checkOut: string,
) {
  const result = await client.query<{ room_type_id: string; date: string; free: number }>(
    `select rt.id as room_type_id, d::date::text as date,
            (case when cd.available is false then 0
                  else coalesce(cd.inventory, rt.rooms_left) end
             - coalesce((
               select sum(i.quantity)
               from booking_items i
               where i.room_type_id = rt.id
                 and i.item_type = 'ROOM'
                 and i.status = 'CONFIRMED'
                 and i.check_in <= d::date and i.check_out > d::date
             ), 0))::int as free
     from room_types rt
     cross join generate_series($2::date, ($3::date - 1), interval '1 day') d
     left join calendar_days cd on cd.room_type_id = rt.id and cd.date = d::date
     where rt.id = any($1::uuid[])`,
    [roomTypeIds, checkIn, checkOut],
  );
  const byRoom = new Map<string, Record<string, number>>();
  for (const row of result.rows) {
    const nights = byRoom.get(row.room_type_id) ?? {};
    nights[row.date] = Math.max(0, row.free);
    byRoom.set(row.room_type_id, nights);
  }
  return byRoom;
}

export type RoomRow = {
  id: string;
  name: string;
  price: number;
  tax_rate: string;
  max_guests: number;
  refundable: boolean;
};

export async function lockRoomTypes(client: PoolClient, hotelId: string | null, roomTypeIds: string[]) {
  // Always lock in id order so two bookings of the same rooms cannot deadlock.
  const rooms = await client.query<RoomRow>(
    `select id, name, price, tax_rate, max_guests, refundable
     from room_types
     where id = any($1::uuid[]) and ($2::uuid is null or hotel_id = $2)
     order by id
     for update`,
    [roomTypeIds, hotelId],
  );
  return rooms.rows;
}

export function mergeRooms(requested: RequestedRoom[]) {
  const merged = new Map<string, number>();
  for (const item of requested) {
    merged.set(item.roomTypeId, (merged.get(item.roomTypeId) ?? 0) + item.quantity);
  }
  return [...merged].map(([roomTypeId, quantity]) => ({ roomTypeId, quantity }));
}

export type CreateHeldBooking = {
  userId: string | null;
  guestHash?: string | null;
  hotelId: string;
  rooms: RequestedRoom[];
  /** Car transfers added to the booking, or the only items of a transfer booking. */
  rides?: RequestedRide[];
  checkIn: string;
  checkOut: string;
  guests: number;
  guest: GuestDetails;
  idempotencyKey: string | null;
  source?: string;
};

/**
 * UC-02/UC-03/UC-05 up to the payment step: holds every room of the booking or none, prices
 * the rides, then records a PENDING_PAYMENT booking with one item per room type and ride.
 * A booking with only rides needs no room hold; it waits for payment until expires_at.
 */
export async function createHeldBooking(input: CreateHeldBooking) {
  if (!input.userId && !input.guestHash) throw new BookingError("unauthorized", 401);
  const store = holds();
  const bookingId = randomUUID();
  const rooms = mergeRooms(input.rooms);
  const requestedRides = input.rides ?? [];
  const totalRooms = rooms.reduce((sum, item) => sum + item.quantity, 0);
  if (
    (!rooms.length && !requestedRides.length) ||
    totalRooms > MAX_ROOMS_PER_BOOKING ||
    (rooms.length > 0 && totalRooms < 1)
  ) {
    throw new BookingError("invalid_occupancy", 400);
  }
  const nights = rooms.length ? nightsBetween(input.checkIn, input.checkOut) : 0;
  let held = false;

  try {
    const outcome = await withTransaction(async (client) => {
      if (input.idempotencyKey) {
        const existing = await client.query<BookedRow>(
          `select ${BOOKING_COLUMNS} from bookings
           where user_id is not distinct from $1 and idempotency_key = $2
             and (user_id is not null or created_at > now() - interval '24 hours') limit 1`,
          [input.userId, input.idempotencyKey],
        );
        if (existing.rows[0]) return { row: existing.rows[0], duplicate: true };
      }

      // Keep a host pause or edit from racing the reservation. Lock hotel before rooms.
      const hotel = await client.query<{ id: string; destination_id: string }>(
        "select id, destination_id from hotels where id = $1 and status = 'live' for share",
        [input.hotelId],
      );
      if (!hotel.rows[0]) throw new BookingError("room_not_found", 404);

      const roomRows = rooms.length
        ? await lockRoomTypes(client, input.hotelId, rooms.map((item) => item.roomTypeId))
        : [];
      if (roomRows.length !== rooms.length) throw new BookingError("room_not_found", 404);
      const byId = new Map(roomRows.map((room) => [room.id, room]));

      if (rooms.length) {
        const capacity = rooms.reduce((sum, item) => sum + byId.get(item.roomTypeId)!.max_guests * item.quantity, 0);
        if (input.guests > capacity) throw new BookingError("guest_capacity_exceeded", 400);
      }
      const rides = await priceRides(client, hotel.rows[0].destination_id, requestedRides);

      let holdExpiresAt = new Date(Date.now() + HOLD_TTL_SECONDS * 1000);
      if (rooms.length) {
        const capacities = await roomCapacities(
          client,
          rooms.map((item) => item.roomTypeId),
          input.checkIn,
          input.checkOut,
        );
        const lines: HoldLine[] = rooms.map((item) => ({
          holdId: randomUUID(),
          roomTypeId: item.roomTypeId,
          quantity: item.quantity,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          capacity: capacities.get(item.roomTypeId) ?? {},
        }));
        const hold = await guardHoldStore(() =>
          store.holdAll({ bookingId, lines, ttlSeconds: HOLD_TTL_SECONDS }),
        );
        if (!hold.ok) {
          throw new BookingError("not_available", 409, {
            date: hold.date,
            availableRooms: hold.availableRooms,
            roomTypeId: hold.roomTypeId,
          });
        }
        held = true;
        holdExpiresAt = hold.expiresAt;
      }

      const priced = rooms.map((item) => {
        const room = byId.get(item.roomTypeId)!;
        const lineTotal = Number(room.price) * nights * item.quantity;
        return {
          ...item,
          room,
          unitPrice: Number(room.price),
          lineTotal,
          taxTotal: Math.round(lineTotal * Number(room.tax_rate)),
        };
      });
      const roomTotal = priced.reduce((sum, item) => sum + item.lineTotal, 0);
      const taxTotal = priced.reduce((sum, item) => sum + item.taxTotal, 0);
      const rideTotal = rides.reduce((sum, ride) => sum + ride.price, 0);
      const total = roomTotal + taxTotal + rideTotal;
      // A booking of rides only is dated by its first pickup, in Vietnam time.
      const firstPickup = rides.length ? Math.min(...rides.map((ride) => ride.pickupMs)) : null;
      const stayCheckIn = rooms.length ? input.checkIn : vietnamDate(firstPickup!);
      const stayCheckOut = rooms.length ? input.checkOut : stayCheckIn;
      const code = `SB-${Date.now().toString(36).toUpperCase()}-${randomUUID().slice(0, 4).toUpperCase()}`;

      const inserted = await client.query<BookedRow>(
        `insert into bookings
          (id, code, user_id, hotel_id, check_in, check_out, nights, guests, rooms,
           room_total, tax_total, total, locked_price, status, expires_at,
           guest_name, guest_email, guest_phone, special_requests, arrival_time,
           source, channel, idempotency_key, refundable, ride_total)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, 'pending_payment', $13,
                 $14, $15, $16, $17, $18, $19, 'ONLINE', $20, $21, $22)
         returning ${BOOKING_COLUMNS}`,
        [
          bookingId,
          code,
          input.userId,
          input.hotelId,
          stayCheckIn,
          stayCheckOut,
          nights,
          input.guests,
          totalRooms,
          roomTotal,
          taxTotal,
          total,
          holdExpiresAt,
          input.guest.name,
          input.guest.email,
          input.guest.phone,
          input.guest.requests,
          input.guest.arrivalTime,
          input.source ?? "web",
          input.idempotencyKey,
          priced.every((item) => item.room.refundable),
          rideTotal,
        ],
      );

      for (const item of priced) {
        await client.query(
          `insert into booking_items
            (booking_id, item_type, room_type_id, check_in, check_out, quantity, passengers,
             unit_price, line_total, tax_total, refundable, status)
           values ($1, 'ROOM', $2, $3, $4, $5, $6, $7, $8, $9, $10, 'PENDING')`,
          [
            bookingId,
            item.roomTypeId,
            input.checkIn,
            input.checkOut,
            item.quantity,
            input.guests,
            item.unitPrice,
            item.lineTotal,
            item.taxTotal,
            item.room.refundable,
          ],
        );
      }

      for (const ride of rides) {
        await client.query(
          `insert into booking_items
            (booking_id, item_type, route_fare_id, pickup_time, landing_time, passengers, luggage,
             quantity, unit_price, line_total, tax_total, refundable, status, pickup_address)
           values ($1, 'RIDE', $2, $3, $4, $5, $6, 1, $7, $7, 0, true, 'PENDING', $8)`,
          [
            bookingId,
            ride.routeFareId,
            new Date(ride.pickupMs),
            ride.landingMs === null ? null : new Date(ride.landingMs),
            ride.passengers,
            ride.luggage,
            ride.price,
            ride.pickupAddress ?? null,
          ],
        );
      }

      await client.query(
        `insert into booking_events (booking_id, event_type, actor_id, metadata)
         values ($1, 'created', $2, $3::jsonb)`,
        [
          bookingId,
          input.userId,
          JSON.stringify({
            rooms: totalRooms, rides: rides.length, nights, total, expiresAt: holdExpiresAt,
            guestHash: input.guestHash ?? undefined,
          }),
        ],
      );

      return { row: inserted.rows[0], duplicate: false };
    });
    return outcome;
  } catch (error) {
    // Do not leave rooms held for a booking that was never saved.
    if (held) await store.release(bookingId).catch(() => undefined);
    throw error;
  }
}

export type ConfirmOutcome =
  | "confirmed"
  | "already_confirmed"
  | "reconfirmed"
  | "unfulfillable"
  | "not_payable";

/**
 * Turns the hold into paid room-nights (UC-03 step "commit"). Runs when a successful
 * payment is settled (see payments/service). When the hold has already expired it
 * tries to take the same rooms again; if they are gone the booking is UNFULFILLABLE
 * and the caller must refund in full (UC-08, NFR-03).
 */
export async function confirmBooking(bookingId: string, options: { ownerId?: string } = {}) {
  const store = holds();
  let release = false;

  const result = await withTransaction(async (client) => {
    const found = await client.query<BookedRow & { hotel_id: string }>(
      `select ${BOOKING_COLUMNS}, hotel_id from bookings where id = $1 for update`,
      [bookingId],
    );
    const booking = found.rows[0];
    if (!booking) throw new BookingError("booking_not_found", 404);
    if (options.ownerId && booking.user_id !== options.ownerId) {
      throw new BookingError("forbidden", 403);
    }
    if (booking.status === "confirmed") {
      return { outcome: "already_confirmed" as ConfirmOutcome, row: booking };
    }
    if (booking.status !== "pending_payment" && booking.status !== "expired") {
      return { outcome: "not_payable" as ConfirmOutcome, row: booking };
    }

    const items = await client.query<{ room_type_id: string; quantity: number }>(
      `select room_type_id, quantity from booking_items
       where booking_id = $1 and item_type = 'ROOM' and status = 'PENDING'`,
      [bookingId],
    );
    const rideItems = await client.query<{ pickup_time: Date }>(
      `select pickup_time from booking_items
       where booking_id = $1 and item_type = 'RIDE' and status = 'PENDING'`,
      [bookingId],
    );
    const roomIds = items.rows.map((item) => item.room_type_id);
    // The same lock as a new hold, so a hold cannot be granted for rooms that are being paid.
    if (roomIds.length) await lockRoomTypes(client, booking.hotel_id, roomIds);

    // A booking is late when its time ran out before the payment arrived. Rooms are
    // late once the hold is gone; a booking of rides only has no hold, so it is late once
    // the sweep has expired it.
    let late = booking.status === "expired";
    if (roomIds.length) late = late || !(await guardHoldStore(() => store.checkActive(bookingId))).active;

    const unfulfillable = async (details: Record<string, unknown>) => {
      await client.query(
        `update bookings set status = 'unfulfillable', expires_at = null where id = $1`,
        [bookingId],
      );
      await client.query(
        `update booking_items set status = 'CANCELLED', cancelled_at = now()
         where booking_id = $1 and status = 'PENDING'`,
        [bookingId],
      );
      await client.query(
        `insert into booking_events (booking_id, event_type, metadata)
         values ($1, 'unfulfillable', $2::jsonb)`,
        [bookingId, JSON.stringify(details)],
      );
      release = true;
      return { outcome: "unfulfillable" as ConfirmOutcome, row: { ...booking, status: "unfulfillable" } };
    };

    let outcome: ConfirmOutcome = "confirmed";
    if (late) {
      // A ride whose pickup is about to start can no longer be dispatched.
      const rideLimit = Date.now() + LATE_PAYMENT_MIN_LEAD_MINUTES * 60_000;
      if (rideItems.rows.some((ride) => new Date(ride.pickup_time).getTime() < rideLimit)) {
        return unfulfillable({ reason: "pickup_too_soon" });
      }
      if (roomIds.length) {
        const capacities = await roomCapacities(client, roomIds, booking.check_in, booking.check_out);
        const lines: HoldLine[] = items.rows.map((item) => ({
          holdId: randomUUID(),
          roomTypeId: item.room_type_id,
          quantity: item.quantity,
          checkIn: booking.check_in,
          checkOut: booking.check_out,
          capacity: capacities.get(item.room_type_id) ?? {},
        }));
        const again = await guardHoldStore(() =>
          store.holdAll({ bookingId, lines, ttlSeconds: 60 }),
        );
        if (!again.ok) return unfulfillable({ date: again.date, roomTypeId: again.roomTypeId });
      }
      outcome = "reconfirmed";
    }

    await client.query(
      `update booking_items set status = 'CONFIRMED' where booking_id = $1 and status = 'PENDING'`,
      [bookingId],
    );
    const updated = await client.query<BookedRow>(
      `update bookings set status = 'confirmed', expires_at = null
       where id = $1 returning ${BOOKING_COLUMNS}`,
      [bookingId],
    );
    // Paid rides go to their partners (UC-07 step 1).
    const tripIds = await createTripRequests(client, bookingId);
    await client.query(
      `insert into booking_events (booking_id, event_type, actor_id, metadata)
       values ($1, 'confirmed', $2, $3::jsonb)`,
      [bookingId, options.ownerId ?? null, JSON.stringify({ outcome, trips: tripIds.length })],
    );
    await client.query(
      `insert into notification_outbox (booking_id, user_id, template, recipient, payload)
       select b.id, b.user_id, 'booking_confirmed', b.guest_email,
              jsonb_build_object('code', b.code, 'hotelId', b.hotel_id, 'checkIn', b.check_in,
                                 'checkOut', b.check_out, 'nights', b.nights, 'rooms', b.rooms,
                                 'rides', (select count(*) from booking_items r
                                           where r.booking_id = b.id and r.item_type = 'RIDE'),
                                 'total', b.total)
       from bookings b where b.id = $1`,
      [bookingId],
    );
    release = true;
    return { outcome, row: updated.rows[0] };
  });

  // The rooms are booked now. Dropping the hold afterwards can only over-count briefly.
  if (release) await store.release(bookingId).catch((error) => console.error("[booking] release failed:", error));
  return result;
}

/** UC-08: marks a still-pending booking EXPIRED once its hold is gone. */
export async function expireBooking(bookingId: string) {
  const store = holds();
  const expired = await withTransaction(async (client) => {
    const found = await client.query<{ status: string; expires_at: Date | null; rooms: number }>(
      `select status, expires_at,
              (select count(*)::int from booking_items i
               where i.booking_id = bookings.id and i.item_type = 'ROOM' and i.status = 'PENDING') as rooms
       from bookings where id = $1 for update`,
      [bookingId],
    );
    const current = found.rows[0];
    if (current?.status !== "pending_payment") return false;
    if (current.rooms > 0) {
      const state = await guardHoldStore(() => store.checkActive(bookingId));
      if (state.active) return false;
    } else if (current.expires_at && new Date(current.expires_at).getTime() > Date.now()) {
      // A booking of rides only has no hold; its own deadline decides.
      return false;
    }

    await client.query(
      "update bookings set status = 'expired' where id = $1",
      [bookingId],
    );
    await client.query(
      `insert into booking_events (booking_id, event_type, metadata)
       values ($1, 'expired', '{}'::jsonb)`,
      [bookingId],
    );
    return true;
  });
  if (expired) await store.release(bookingId).catch(() => undefined);
  return expired;
}

/** The hold timer (C_HoldTimer): expires pending bookings whose hold ran out. */
export async function sweepExpiredBookings(limit = 100) {
  const due = await withTransaction(async (client) => {
    const rows = await client.query<{ id: string }>(
      `select id from bookings
       where status = 'pending_payment' and expires_at is not null and expires_at <= now()
       order by expires_at limit $1`,
      [limit],
    );
    return rows.rows.map((row) => row.id);
  });
  let expired = 0;
  for (const id of due) {
    try {
      if (await expireBooking(id)) expired += 1;
    } catch (error) {
      console.error("[booking] could not expire", id, error);
    }
  }
  return { checked: due.length, expired };
}

type CancelInput = {
  bookingId: string;
  user: { id: string; role: string };
  reason: string | null;
  itemIds?: string[];
  /** Work everything out, then roll the transaction back (see previewCancellation). */
  dryRun?: boolean;
};

export type CancelPreview = {
  /** The booking has not been paid, so cancelling it releases the hold and refunds nothing. */
  pendingPayment: boolean;
  items: { id: string; type: "ROOM" | "RIDE"; label: string; total: number; refund: number }[];
  refundTotal: number;
};

class CancelPreviewSignal extends Error {
  constructor(readonly preview: CancelPreview) {
    super("cancel_preview");
  }
}

/**
 * UC-04 step 3: the refund the customer would get, shown before they confirm. It runs the real
 * cancellation inside a transaction and rolls it back, so the figures always match what
 * cancelling does and nothing is written.
 */
export async function previewCancellation(input: Omit<CancelInput, "dryRun">): Promise<CancelPreview> {
  try {
    await cancelBookingItems({ ...input, dryRun: true });
  } catch (error) {
    if (error instanceof CancelPreviewSignal) return error.preview;
    throw error;
  }
  throw new Error("cancellation preview did not run");
}

/**
 * UC-04: cancels some or all room items of a booking, with the refund of each item
 * worked out from its own check-in date. A booking that is still waiting for payment is
 * simply released with no refund.
 */
export async function cancelBookingItems(input: CancelInput) {
  const store = holds();
  let release = false;

  const result = await withTransaction(async (client) => {
    const found = await client.query<{
      id: string;
      code: string;
      user_id: string | null;
      hotel_id: string;
      channel: string;
      status: string;
      check_in: string;
      guest_email: string | null;
    }>(
      `select id, code, user_id, hotel_id, channel, status, check_in::text as check_in, guest_email
       from bookings where id = $1 for update`,
      [input.bookingId],
    );
    const booking = found.rows[0];
    if (!booking) throw new BookingError("booking_not_found", 404);
    // A walk-in or phone booking has no account: the host of the property cancels it at the desk.
    const deskBooking = booking.channel !== "ONLINE";
    if (deskBooking) {
      const owns =
        input.user.role === "admin" ||
        (input.user.role === "host" &&
          (
            await client.query("select 1 from host_properties where hotel_id = $1 and host_id = $2", [
              booking.hotel_id,
              input.user.id,
            ])
          ).rows.length > 0);
      if (!owns) throw new BookingError("forbidden", 403);
    } else if (booking.user_id !== input.user.id && input.user.role !== "admin") {
      throw new BookingError("forbidden", 403);
    }
    if (booking.status === "cancelled") throw new BookingError("already_cancelled", 409);

    const pendingPayment = booking.status === "pending_payment";
    if (!pendingPayment && booking.status !== "confirmed" && booking.status !== "partially_cancelled") {
      throw new BookingError("not_cancellable", 409);
    }

    // A room item starts on its check-in date, a ride item at its pickup time.
    const open = await client.query<{
      id: string;
      item_type: "ROOM" | "RIDE";
      line_total: number;
      tax_total: number;
      refundable: boolean;
      check_in: string | null;
      pickup_time: Date | null;
      status: string;
    }>(
      `select id, item_type, line_total, tax_total, refundable, check_in::text as check_in,
              pickup_time, status
       from booking_items
       where booking_id = $1 and status in ('PENDING', 'CONFIRMED')
       order by created_at, id
       for update`,
      [input.bookingId],
    );
    const started = (item: (typeof open.rows)[number]) =>
      item.item_type === "RIDE"
        ? new Date(item.pickup_time!).getTime() <= Date.now()
        : item.check_in! <= todayISO();
    const wanted = input.itemIds ? new Set(input.itemIds) : null;
    if (wanted && ![...wanted].every((id) => open.rows.some((item) => item.id === id))) {
      throw new BookingError("item_not_cancellable", 409);
    }
    if (pendingPayment && wanted && wanted.size !== open.rows.length) {
      throw new BookingError("pending_full_cancellation_only", 409);
    }
    // A preview may omit started services. A write must honor the exact selection.
    const targets = open.rows.filter((item) =>
      wanted ? wanted.has(item.id) : !input.dryRun || pendingPayment || !started(item),
    );
    if (!targets.length) throw new BookingError("not_cancellable", 409);
    if (!pendingPayment && targets.some(started)) {
      throw new BookingError("cannot_cancel_after_checkin", 409);
    }

    let refundTotal = 0;
    const lines: { id: string; type: "ROOM" | "RIDE"; total: number; refund: number }[] = [];
    for (const item of targets) {
      const total = item.line_total + item.tax_total;
      // Money taken at the desk is settled at the desk, not through the gateway.
      const refund = pendingPayment || deskBooking
        ? 0
        : item.item_type === "RIDE"
          ? refundForStart(total, new Date(item.pickup_time!).getTime(), item.refundable)
          : refundFor(total, item.check_in!, item.refundable);
      refundTotal += refund;
      lines.push({ id: item.id, type: item.item_type, total, refund });
      await client.query(
        `update booking_items set status = 'CANCELLED', cancelled_at = now(), refund_total = $2
         where id = $1`,
        [item.id, refund],
      );
    }

    if (input.dryRun) {
      const names = await client.query<{ id: string; label: string }>(
        `select i.id, coalesce(r.name, 'Xe đưa đón') as label
         from booking_items i left join room_types r on r.id = i.room_type_id
         where i.id = any($1::uuid[])`,
        [lines.map((line) => line.id)],
      );
      const label = new Map(names.rows.map((row) => [row.id, row.label]));
      // Throwing rolls the transaction back: nothing above is kept.
      throw new CancelPreviewSignal({
        pendingPayment,
        items: lines.map((line) => ({ ...line, label: label.get(line.id) ?? "Mục đặt" })),
        refundTotal,
      });
    }

    // A completed ride is no longer open, but is still part of the paid booking.
    const hasRemaining = open.rows.length > targets.length || (!pendingPayment && (
      await client.query("select 1 from booking_items where booking_id = $1 and status = 'COMPLETED' limit 1", [input.bookingId])
    ).rows.length > 0);
    const status = hasRemaining ? "partially_cancelled" : "cancelled";
    const updated = await client.query<{
      id: string;
      code: string;
      status: string;
      refund_total: number;
      cancelled_at: string | null;
    }>(
      `update bookings
       set status = $2,
           refund_total = refund_total + $3,
           cancelled_at = case when $2 = 'cancelled' then now() else cancelled_at end,
           cancelled_by = case when $2 = 'cancelled' then $4::uuid else cancelled_by end,
           cancellation_reason = coalesce($5, cancellation_reason),
           expires_at = case when $2 = 'cancelled' then null else expires_at end
       where id = $1
       returning id, code, status, refund_total, cancelled_at`,
      [input.bookingId, status, refundTotal, input.user.id, input.reason],
    );

    // The partner is told about every cancelled ride.
    await cancelTripsForItems(
      client,
      input.bookingId,
      targets.filter((item) => item.item_type === "RIDE").map((item) => item.id),
    );

    await client.query(
      `insert into booking_events (booking_id, event_type, actor_id, metadata)
       values ($1, $2, $3, $4::jsonb)`,
      [
        input.bookingId,
        status === "cancelled" ? "cancelled" : "partially_cancelled",
        input.user.id,
        JSON.stringify({
          refundTotal,
          reason: input.reason,
          itemIds: targets.map((item) => item.id),
        }),
      ],
    );
    if (booking.guest_email) {
      await client.query(
        `insert into notification_outbox (booking_id, user_id, template, recipient, payload)
         values ($1, $2, 'booking_cancelled', $3, $4::jsonb)`,
        [
          input.bookingId,
          booking.user_id,
          booking.guest_email,
          JSON.stringify({ code: booking.code, refundTotal, reason: input.reason }),
        ],
      );
    }
    if (input.user.role === "admin") {
      await client.query(
        `insert into admin_audit_log (actor_id, action, entity_type, entity_id, metadata)
         values ($1, 'booking_cancelled_by_admin', 'booking', $2, $3::jsonb)`,
        [
          input.user.id,
          input.bookingId,
          JSON.stringify({ code: booking.code, refundTotal, reason: input.reason }),
        ],
      );
    }

    // The money goes back to the payment that confirmed the booking; the gateway call is
    // made by the caller after this transaction commits (see settleRefunds).
    let refundId: string | null = null;
    if (refundTotal > 0) {
      const paymentId = await appliedPaymentFor(client, input.bookingId);
      if (paymentId) {
        refundId = await recordRefund(client, {
          paymentId,
          bookingId: input.bookingId,
          amount: refundTotal,
          kind: "cancellation",
          reason: input.reason ?? "Hủy đặt phòng theo chính sách hoàn tiền",
        });
      }
    }

    release = pendingPayment || status === "cancelled";
    return { ...updated.rows[0], refundIds: refundId ? [refundId] : [] };
  });

  if (release) await store.release(input.bookingId).catch(() => undefined);
  return result;
}

export async function loadBookingItems(bookingId: string) {
  const rows = await dbQuery<{
    id: string;
    room_type_id: string;
    room_name: string;
    quantity: number;
    unit_price: number;
    line_total: number;
    tax_total: number;
    status: string;
  }>(
    `select i.id, i.room_type_id, r.name as room_name, i.quantity, i.unit_price,
            i.line_total, i.tax_total, i.status
     from booking_items i
     join room_types r on r.id = i.room_type_id
     where i.booking_id = $1 and i.item_type = 'ROOM'
     order by i.created_at, r.name, i.id`,
    [bookingId],
  );
  return rows.map<BookedItem>((row) => ({
    id: row.id,
    roomTypeId: row.room_type_id,
    roomName: row.room_name,
    quantity: row.quantity,
    unitPrice: row.unit_price,
    lineTotal: row.line_total,
    taxTotal: row.tax_total,
    status: row.status,
  }));
}
