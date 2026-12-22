import "server-only";
import type { PoolClient } from "pg";
import { dbQuery } from "../db";

// Car transfers (report UC-05): fixed-price rides between a hub (airport, station or bus
// terminal) and a property's area, priced from route_fare and paid with the booking.

export class TransportError extends Error {
  constructor(
    public code: string,
    public status: number,
    public details?: Record<string, unknown>,
  ) {
    super(code);
  }
}

/** A ride cannot be requested less than 3 hours before pickup, so a partner has time to react. */
export const TRANSFER_MIN_LEAD_MINUTES = 180;
/** A late payment still confirms a ride only while the pickup is at least an hour away. */
export const LATE_PAYMENT_MIN_LEAD_MINUTES = 60;
export const MAX_RIDES_PER_BOOKING = 4;
export const MAX_RIDE_ADVANCE_DAYS = 730;
export const MAX_RIDE_LUGGAGE = 30;
export const MAX_RIDE_PASSENGERS = 16;

export type RequestedRide = {
  routeFareId: string;
  /** ISO timestamp of the pickup. */
  pickupTime: string;
  passengers: number;
  luggage: number;
  /** Flight landing time for airport pickups, when the guest knows it. */
  landingTime: string | null;
  /** Address typed by the guest when the pickup (or drop-off) is not the airport/station of the fare. */
  pickupAddress?: string | null;
};

export type PricedRide = RequestedRide & {
  pickupMs: number;
  landingMs: number | null;
  price: number;
  vehicleType: string;
  origin: string;
  destination: string;
};

export type TransferOption = {
  routeFareId: string;
  direction: "to_property" | "from_property";
  origin: string;
  destination: string;
  vehicleType: string;
  capacity: number;
  luggageLimit: number;
  price: number;
};

export type TransferOptions = {
  options: TransferOption[];
  /** Name of the property, shown instead of the generic "Khu vực …" end of a route. */
  hotelName: string;
  /** True when the area has fares but none of them fits the passengers and luggage (UC-05 2a). */
  noVehicleFits: boolean;
  /** True when the area has no transfer service at all. */
  noService: boolean;
};

/** The date of an instant in Vietnam (UTC+7), as used for check-in and check-out dates. */
export function vietnamDate(ms: number) {
  return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);
}

type FareRow = {
  id: string;
  direction: "to_property" | "from_property";
  origin: string;
  destination: string;
  vehicle_type: string;
  capacity: number;
  luggage_limit: number;
  fixed_price: number;
};

/**
 * UC-05 step 2: the vehicle types that fit the passengers and luggage, with the fixed
 * price of the route. Where several partners serve the same route and vehicle type, the
 * cheapest fare is offered.
 */
export async function transferOptions(hotelId: string, passengers: number, luggage: number): Promise<TransferOptions> {
  const rows = await dbQuery<FareRow & { hotel_name: string }>(
    `select rf.id, rf.direction, rf.origin, rf.destination, rf.vehicle_type,
            rf.capacity, rf.luggage_limit, rf.fixed_price, h.name as hotel_name
     from route_fares rf
     join partners p on p.id = rf.partner_id and p.status = 'ACTIVE'
     join hotels h on h.destination_id = rf.destination_id
     where h.id = $1 and rf.active
     order by rf.direction, rf.fixed_price, rf.capacity, rf.id`,
    [hotelId],
  );
  const fitting = rows.filter((row) => row.capacity >= passengers && row.luggage_limit >= luggage);
  const cheapest = new Map<string, FareRow>();
  for (const row of fitting) {
    const key = `${row.direction}|${row.origin}|${row.destination}|${row.vehicle_type}`;
    if (!cheapest.has(key)) cheapest.set(key, row);
  }
  let hotelName = rows[0]?.hotel_name ?? "";
  if (!hotelName) {
    hotelName = (await dbQuery<{ name: string }>("select name from hotels where id = $1", [hotelId]))[0]?.name ?? "";
  }
  return {
    hotelName,
    options: [...cheapest.values()].map((row) => ({
      routeFareId: row.id,
      direction: row.direction,
      origin: row.origin,
      destination: row.destination,
      vehicleType: row.vehicle_type,
      capacity: row.capacity,
      luggageLimit: row.luggage_limit,
      price: row.fixed_price,
    })),
    noVehicleFits: rows.length > 0 && fitting.length === 0,
    noService: rows.length === 0,
  };
}

function instant(value: string | null) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Checks every requested ride against the fares of the property's area and returns the
 * locked price of each. Nothing is saved here.
 */
export async function priceRides(
  client: PoolClient,
  destinationId: string,
  rides: RequestedRide[],
  now = Date.now(),
): Promise<PricedRide[]> {
  if (rides.length > MAX_RIDES_PER_BOOKING) throw new TransportError("too_many_rides", 400);
  const priced: PricedRide[] = [];
  for (const ride of rides) {
    const pickupMs = instant(ride.pickupTime);
    if (pickupMs === null) throw new TransportError("invalid_pickup_time", 400);
    if (pickupMs < now + TRANSFER_MIN_LEAD_MINUTES * 60_000) {
      throw new TransportError("pickup_too_soon", 400, { minimumMinutes: TRANSFER_MIN_LEAD_MINUTES });
    }
    if (pickupMs > now + MAX_RIDE_ADVANCE_DAYS * 86_400_000) throw new TransportError("too_far_in_advance", 400);
    if (
      !Number.isInteger(ride.passengers) || ride.passengers < 1 || ride.passengers > MAX_RIDE_PASSENGERS ||
      !Number.isInteger(ride.luggage) || ride.luggage < 0 || ride.luggage > MAX_RIDE_LUGGAGE
    ) {
      throw new TransportError("invalid_ride_occupancy", 400);
    }
    const landingMs = instant(ride.landingTime);
    if (ride.landingTime && landingMs === null) throw new TransportError("invalid_pickup_time", 400);
    const pickupAddress = (ride.pickupAddress ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
    if (pickupAddress && (pickupAddress.length < 3 || pickupAddress.length > 200)) {
      throw new TransportError("invalid_pickup_address", 400);
    }

    const fare = await client.query<FareRow & { destination_id: string | null; active: boolean; status: string }>(
      `select rf.id, rf.direction, rf.origin, rf.destination, rf.vehicle_type, rf.capacity,
              rf.luggage_limit, rf.fixed_price, rf.destination_id, rf.active, p.status
       from route_fares rf join partners p on p.id = rf.partner_id
       where rf.id = $1`,
      [ride.routeFareId],
    );
    const row = fare.rows[0];
    if (!row || !row.active || row.status !== "ACTIVE" || row.destination_id !== destinationId) {
      throw new TransportError("route_not_found", 404);
    }
    if (ride.passengers > row.capacity || ride.luggage > row.luggage_limit) {
      throw new TransportError("no_vehicle_fits", 409, { capacity: row.capacity, luggageLimit: row.luggage_limit });
    }
    priced.push({
      ...ride,
      pickupAddress: pickupAddress || null,
      pickupMs,
      landingMs,
      price: row.fixed_price,
      vehicleType: row.vehicle_type,
      origin: row.origin,
      destination: row.destination,
    });
  }
  return priced;
}
