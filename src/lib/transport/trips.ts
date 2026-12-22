import "server-only";
import type { PoolClient } from "pg";
import { dbQuery, withTransaction } from "../db";
import { raiseTransportIncident } from "../guarantee/transport";
import { settleBookingStatus } from "../guarantee/common";
import { rideRoute } from "../ride-place";
import { TransportError } from "../transport";

// Dispatch of paid rides (report UC-07). A paid ride item gets one trip, sent to the
// partner that owns the fare. The partner assigns a vehicle and a driver of its own.

export type TripStatus =
  | "REQUESTED" | "ASSIGNED" | "DECLINED" | "NO_RESPONSE" | "UNASSIGNED" | "COMPLETED" | "CANCELLED";

/** Trips that still need or have a crew; used to find the ones that can be changed. */
const OPEN_STATUSES: TripStatus[] = ["REQUESTED", "ASSIGNED", "UNASSIGNED"];

async function notifyPartnerUsers(
  client: PoolClient,
  partnerId: string,
  bookingId: string,
  template: string,
  payload: Record<string, unknown>,
) {
  await client.query(
    `insert into notification_outbox (booking_id, user_id, template, recipient, payload)
     select $1, u.id, $3, u.email, $4::jsonb from users u where u.partner_id = $2`,
    [bookingId, partnerId, template, JSON.stringify(payload)],
  );
}

/**
 * Runs inside the transaction that confirms a booking: every confirmed ride item gets a
 * trip request with the deadline of the partner's contract (UC-07 step 1).
 */
export async function createTripRequests(client: PoolClient, bookingId: string) {
  const created = await client.query<{ id: string; partner_id: string; pickup_time: Date; item_id: string }>(
    `insert into trips (item_id, partner_id, pickup_time, landing_time, response_deadline)
     select i.id, rf.partner_id, i.pickup_time, i.landing_time,
            now() + make_interval(mins => p.sla_response_minutes)
     from booking_items i
     join route_fares rf on rf.id = i.route_fare_id
     join partners p on p.id = rf.partner_id
     where i.booking_id = $1 and i.item_type = 'RIDE' and i.status = 'CONFIRMED'
     on conflict (item_id) do nothing
     returning id, partner_id, pickup_time, item_id`,
    [bookingId],
  );
  for (const trip of created.rows) {
    await client.query(
      `insert into booking_events (booking_id, event_type, metadata)
       values ($1, 'trip_requested', $2::jsonb)`,
      [bookingId, JSON.stringify({ tripId: trip.id, partnerId: trip.partner_id, itemId: trip.item_id })],
    );
    await notifyPartnerUsers(client, trip.partner_id, bookingId, "trip_requested", {
      tripId: trip.id,
      pickupTime: new Date(trip.pickup_time).toISOString(),
    });
  }
  return created.rows.map((row) => row.id);
}

/** A cancelled ride item cancels its trip and tells the partner (UC-04 postcondition). */
export async function cancelTripsForItems(client: PoolClient, bookingId: string, itemIds: string[]) {
  if (!itemIds.length) return;
  const cancelled = await client.query<{ id: string; partner_id: string; was_assigned: boolean }>(
    `update trips t set status = 'CANCELLED', updated_at = now()
     from trips old
     where old.id = t.id and t.item_id = any($1::uuid[]) and t.status = any($2::text[])
     returning t.id, t.partner_id, (old.status = 'ASSIGNED') as was_assigned`,
    [itemIds, OPEN_STATUSES],
  );
  for (const trip of cancelled.rows) {
    await notifyPartnerUsers(client, trip.partner_id, bookingId, "trip_cancelled", { tripId: trip.id });
  }
}

export type PartnerTrip = {
  id: string;
  bookingCode: string;
  hotelName: string;
  guestName: string;
  guestPhone: string | null;
  origin: string;
  destination: string;
  vehicleType: string;
  passengers: number;
  luggage: number;
  pickupTime: string;
  landingTime: string | null;
  /** Address typed by the guest in place of the airport/station, when there is one. */
  pickupAddress: string | null;
  responseDeadline: string;
  arrivedAt: string | null;
  status: TripStatus;
  vehicleId: string | null;
  driverId: string | null;
  plateNumber: string | null;
  driverName: string | null;
  driverPhone: string | null;
  price: number;
};

type TripRow = {
  id: string;
  code: string;
  hotel_name: string;
  guest_name: string;
  guest_phone: string | null;
  origin: string;
  destination: string;
  vehicle_type: string;
  passengers: number;
  luggage: number;
  pickup_time: Date;
  landing_time: Date | null;
  pickup_address: string | null;
  response_deadline: Date;
  arrived_at: Date | null;
  status: TripStatus;
  vehicle_id: string | null;
  driver_id: string | null;
  plate_number: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  line_total: number;
};

const iso = (value: Date | string | null) => (value ? new Date(value).toISOString() : null);

export async function listPartnerTrips(partnerId: string, limit = 200): Promise<PartnerTrip[]> {
  const rows = await dbQuery<TripRow>(
    `select t.id, b.code, h.name as hotel_name, b.guest_name, b.guest_phone,
            rf.origin, rf.destination, rf.vehicle_type, coalesce(i.passengers, 1) as passengers,
            coalesce(i.luggage, 0) as luggage, t.pickup_time, t.landing_time, i.pickup_address,
            t.response_deadline,
            t.arrived_at, t.status, t.vehicle_id, t.driver_id, v.plate_number,
            d.name as driver_name, d.phone as driver_phone, i.line_total
     from trips t
     join booking_items i on i.id = t.item_id
     join bookings b on b.id = i.booking_id
     join hotels h on h.id = b.hotel_id
     join route_fares rf on rf.id = i.route_fare_id
     left join vehicles v on v.id = t.vehicle_id
     left join drivers d on d.id = t.driver_id
     where t.partner_id = $1
     order by (t.status in ('REQUESTED', 'UNASSIGNED')) desc, t.pickup_time
     limit $2`,
    [partnerId, limit],
  );
  return rows.map((row) => ({
    id: row.id,
    bookingCode: row.code,
    hotelName: row.hotel_name,
    guestName: row.guest_name,
    guestPhone: row.guest_phone,
    origin: row.origin,
    destination: row.destination,
    vehicleType: row.vehicle_type,
    passengers: row.passengers,
    luggage: row.luggage,
    pickupTime: iso(row.pickup_time)!,
    landingTime: iso(row.landing_time),
    pickupAddress: row.pickup_address,
    responseDeadline: iso(row.response_deadline)!,
    arrivedAt: iso(row.arrived_at),
    status: row.status,
    vehicleId: row.vehicle_id,
    driverId: row.driver_id,
    plateNumber: row.plate_number,
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    price: row.line_total,
  }));
}

type LockedTrip = {
  id: string;
  partner_id: string;
  status: TripStatus;
  pickup_time: Date;
  item_id: string;
  booking_id: string;
  passengers: number | null;
  user_id: string | null;
  guest_email: string;
  code: string;
};

async function lockTrip(client: PoolClient, tripId: string, partnerId: string) {
  const found = await client.query<LockedTrip>(
    `select t.id, t.partner_id, t.status, t.pickup_time, t.item_id, i.booking_id, i.passengers,
            b.user_id, b.guest_email, b.code
     from trips t
     join booking_items i on i.id = t.item_id
     join bookings b on b.id = i.booking_id
     where t.id = $1
     for update of t`,
    [tripId],
  );
  const trip = found.rows[0];
  if (!trip || trip.partner_id !== partnerId) throw new TransportError("trip_not_found", 404);
  return trip;
}

/**
 * UC-07 steps 3 to 5: assigns one of the partner's vehicles and drivers. The database
 * refuses a vehicle or driver that already has an overlapping ASSIGNED trip (NFR-02).
 */
export async function assignTrip(input: { tripId: string; partnerId: string; vehicleId: string; driverId: string; actorId: string }) {
  return withTransaction(async (client) => {
    const trip = await lockTrip(client, input.tripId, input.partnerId);
    if (!["REQUESTED", "ASSIGNED", "UNASSIGNED"].includes(trip.status)) {
      throw new TransportError("trip_not_assignable", 409, { status: trip.status });
    }
    if (new Date(trip.pickup_time).getTime() <= Date.now()) throw new TransportError("pickup_passed", 409);

    const vehicle = await client.query<{ id: string; capacity: number; plate_number: string }>(
      "select id, capacity, plate_number from vehicles where id = $1 and partner_id = $2",
      [input.vehicleId, input.partnerId],
    );
    const driver = await client.query<{ id: string; name: string; phone: string }>(
      "select id, name, phone from drivers where id = $1 and partner_id = $2",
      [input.driverId, input.partnerId],
    );
    if (!vehicle.rows[0]) throw new TransportError("vehicle_not_found", 404);
    if (!driver.rows[0]) throw new TransportError("driver_not_found", 404);
    if (trip.passengers && vehicle.rows[0].capacity < trip.passengers) {
      throw new TransportError("vehicle_too_small", 409, { capacity: vehicle.rows[0].capacity });
    }

    try {
      await client.query("savepoint assign_trip");
      await client.query(
        `update trips set vehicle_id = $2, driver_id = $3, status = 'ASSIGNED',
                assigned_at = now(), decline_reason = null, updated_at = now()
         where id = $1`,
        [trip.id, input.vehicleId, input.driverId],
      );
      await client.query("release savepoint assign_trip");
    } catch (error) {
      await client.query("rollback to savepoint assign_trip");
      const message = (error as { message?: string }).message ?? "";
      if ((error as { code?: string }).code === "23P01") {
        throw new TransportError(message.includes("driver_busy") ? "driver_busy" : "vehicle_busy", 409);
      }
      throw error;
    }

    await client.query(
      `insert into booking_events (booking_id, event_type, actor_id, metadata)
       values ($1, 'trip_assigned', $2, $3::jsonb)`,
      [trip.booking_id, input.actorId, JSON.stringify({ tripId: trip.id, vehicleId: input.vehicleId, driverId: input.driverId })],
    );
    // The guest gets the driver's name, phone number and plate (UC-07 step 5).
    await client.query(
      `insert into notification_outbox (booking_id, user_id, template, recipient, payload)
       values ($1, $2, 'driver_details', $3, $4::jsonb)`,
      [
        trip.booking_id,
        trip.user_id,
        trip.guest_email,
        JSON.stringify({
          code: trip.code,
          pickupTime: new Date(trip.pickup_time).toISOString(),
          driverName: driver.rows[0].name,
          driverPhone: driver.rows[0].phone,
          plateNumber: vehicle.rows[0].plate_number,
        }),
      ],
    );
    return { tripId: trip.id, status: "ASSIGNED" as const };
  });
}

/** UC-07 alternative 3a: the partner reports that it cannot serve the trip. */
export async function declineTrip(input: { tripId: string; partnerId: string; actorId: string; reason: string | null }) {
  return withTransaction(async (client) => {
    const trip = await lockTrip(client, input.tripId, input.partnerId);
    if (!["REQUESTED", "ASSIGNED", "UNASSIGNED"].includes(trip.status)) {
      throw new TransportError("trip_not_assignable", 409, { status: trip.status });
    }
    await client.query(
      `update trips set status = 'DECLINED', vehicle_id = null, driver_id = null,
              decline_reason = $2, updated_at = now() where id = $1`,
      [trip.id, input.reason],
    );
    await client.query(
      `insert into booking_events (booking_id, event_type, actor_id, metadata)
       values ($1, 'trip_declined', $2, $3::jsonb)`,
      [trip.booking_id, input.actorId, JSON.stringify({ tripId: trip.id, reason: input.reason })],
    );
    // UC-07 3a: a trip the partner cannot serve starts the guarantee flow (UC-09).
    const incident = await raiseTransportIncident(client, {
      tripId: trip.id, type: "CAR_UNAVAILABLE", reportedBy: input.actorId, note: input.reason,
    });
    return { tripId: trip.id, bookingId: trip.booking_id, status: "DECLINED" as const, incidentId: incident.id };
  });
}

/** Stamps the time the driver reached the pickup point (used for the on-time rate). */
export async function markArrived(input: { tripId: string; partnerId: string; actorId: string }) {
  return withTransaction(async (client) => {
    const trip = await lockTrip(client, input.tripId, input.partnerId);
    if (trip.status !== "ASSIGNED") throw new TransportError("trip_not_assigned", 409, { status: trip.status });
    if (new Date(trip.pickup_time).getTime() - Date.now() > 60 * 60_000) {
      throw new TransportError("too_early", 409);
    }
    await client.query(
      "update trips set arrived_at = coalesce(arrived_at, now()), updated_at = now() where id = $1",
      [trip.id],
    );
    await client.query(
      `insert into booking_events (booking_id, event_type, actor_id, metadata)
       values ($1, 'trip_arrived', $2, $3::jsonb)`,
      [trip.booking_id, input.actorId, JSON.stringify({ tripId: trip.id })],
    );
    return { tripId: trip.id, status: "ASSIGNED" as const };
  });
}

/** Marks the ride done. Only completed rides count for the partner's payout (BR-04). */
export async function completeTrip(input: { tripId: string; partnerId: string; actorId: string }) {
  return withTransaction(async (client) => {
    const trip = await lockTrip(client, input.tripId, input.partnerId);
    if (trip.status !== "ASSIGNED") throw new TransportError("trip_not_assigned", 409, { status: trip.status });
    if (new Date(trip.pickup_time).getTime() - Date.now() > 60 * 60_000) {
      throw new TransportError("too_early", 409);
    }
    await client.query(
      `update trips set status = 'COMPLETED', arrived_at = coalesce(arrived_at, now()), updated_at = now()
       where id = $1`,
      [trip.id],
    );
    await client.query("update booking_items set status = 'COMPLETED' where id = $1", [trip.item_id]);
    await settleBookingStatus(client, trip.booking_id);
    await client.query(
      `insert into booking_events (booking_id, event_type, actor_id, metadata)
       values ($1, 'trip_completed', $2, $3::jsonb)`,
      [trip.booking_id, input.actorId, JSON.stringify({ tripId: trip.id })],
    );
    return { tripId: trip.id, status: "COMPLETED" as const };
  });
}

/**
 * UC-07 alternative 3b: a trip request that nobody answered before the partner's
 * contractual deadline becomes NO_RESPONSE. The guarantee flow (UC-09) takes it from there.
 */
export async function sweepTripDeadlines(limit = 100) {
  return withTransaction(async (client) => {
    const late = await client.query<{ id: string; booking_id: string; partner_id: string }>(
      `update trips t set status = 'NO_RESPONSE', updated_at = now()
       from booking_items i
       where i.id = t.item_id and t.id in (
         select id from trips where status = 'REQUESTED' and response_deadline <= now()
         order by response_deadline limit $1 for update skip locked
       )
       returning t.id, i.booking_id, t.partner_id`,
      [limit],
    );
    for (const trip of late.rows) {
      await client.query(
        `insert into booking_events (booking_id, event_type, metadata)
         values ($1, 'trip_no_response', $2::jsonb)`,
        [trip.booking_id, JSON.stringify({ tripId: trip.id, partnerId: trip.partner_id })],
      );
      // UC-07 3b: no answer before the deadline counts as "no car available" (UC-09 1a).
      await raiseTransportIncident(client, {
        tripId: trip.id, type: "CAR_UNAVAILABLE", reportedBy: null, note: "Đối tác không phản hồi trước hạn",
      });
    }
    return late.rows.map((row) => row.id);
  });
}

// ---- what the guest sees (booking confirmation, account)

export type BookedRide = {
  id: string;
  /** The trip a partner serves for this ride; guests report incidents against it. */
  tripId: string | null;
  origin: string;
  destination: string;
  /** "Ga Phan Thiết → Hotel X": the property's name and the guest's own address already filled in. */
  route: string;
  /** Address typed by the guest in place of the airport/station, when there is one. */
  pickupAddress: string | null;
  vehicleType: string;
  pickupTime: string;
  pickupPassed: boolean;
  passengers: number;
  luggage: number;
  price: number;
  status: string;
  tripStatus: TripStatus | null;
  driverName: string | null;
  driverPhone: string | null;
  plateNumber: string | null;
};

export async function loadBookedRides(bookingId: string): Promise<BookedRide[]> {
  const rows = await dbQuery<{
    id: string;
    trip_id: string | null;
    origin: string;
    destination: string;
    direction: "to_property" | "from_property";
    hotel_name: string;
    pickup_address: string | null;
    vehicle_type: string;
    pickup_time: Date;
    passengers: number;
    luggage: number;
    line_total: number;
    pickup_passed: boolean;
    status: string;
    trip_status: TripStatus | null;
    driver_name: string | null;
    driver_phone: string | null;
    plate_number: string | null;
  }>(
    `select i.id, t.id as trip_id, rf.origin, rf.destination, rf.direction, h.name as hotel_name,
            i.pickup_address, rf.vehicle_type, i.pickup_time,
            coalesce(i.passengers, 1) as passengers, coalesce(i.luggage, 0) as luggage,
            i.line_total, i.pickup_time <= now() as pickup_passed, i.status, t.status as trip_status,
            case when t.status = 'ASSIGNED' then d.name end as driver_name,
            case when t.status = 'ASSIGNED' then d.phone end as driver_phone,
            case when t.status = 'ASSIGNED' then v.plate_number end as plate_number
     from booking_items i
     join bookings bk on bk.id = i.booking_id
     join hotels h on h.id = bk.hotel_id
     join route_fares rf on rf.id = i.route_fare_id
     left join trips t on t.item_id = i.id
     left join drivers d on d.id = t.driver_id
     left join vehicles v on v.id = t.vehicle_id
     where i.booking_id = $1 and i.item_type = 'RIDE'
     order by i.pickup_time, i.id`,
    [bookingId],
  );
  return rows.map((row) => ({
    id: row.id,
    tripId: row.trip_id,
    origin: row.origin,
    destination: row.destination,
    route: rideRoute(
      { origin: row.origin, destination: row.destination, direction: row.direction, pickupAddress: row.pickup_address },
      row.hotel_name,
    ),
    pickupAddress: row.pickup_address,
    vehicleType: row.vehicle_type,
    pickupTime: iso(row.pickup_time)!,
    pickupPassed: row.pickup_passed,
    passengers: row.passengers,
    luggage: row.luggage,
    price: row.line_total,
    status: row.status,
    tripStatus: row.trip_status,
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    plateNumber: row.plate_number,
  }));
}
