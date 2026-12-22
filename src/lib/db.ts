import "server-only";
import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { roomOffer, type RoomOffer } from "./room-selection";
import { ROOM_SUMMARY_JOIN } from "./booking-sql";
import { getHoldStore } from "./holds";
import type { Booking, Hotel, HotelImage, HotelPolicies, RatePlan, Review, RoomType } from "./types";

const connectionString = process.env.DATABASE_URL;

const globalForPg = globalThis as unknown as { smartbookPool?: Pool };

export const pool = connectionString
  ? globalForPg.smartbookPool ??
    new Pool({
      connectionString,
      ssl: connectionString.includes("sslmode=") ? undefined : { rejectUnauthorized: false },
      max: 3,
    })
  : null;

if (connectionString && pool && process.env.NODE_ENV !== "production") {
  globalForPg.smartbookPool = pool;
}

export function hasDatabase() {
  return Boolean(connectionString);
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: unknown[] = [],
) {
  if (!pool) throw new Error("DATABASE_URL is not configured");
  const result = await pool.query<T>(text, values as never[]);
  return result.rows;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>) {
  if (!pool) throw new Error("DATABASE_URL is not configured");
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

type HotelRow = {
  id: string;
  slug: string;
  name: string;
  destination_slug: string;
  destination_name: string;
  destination_region: string;
  type: Hotel["type"];
  stars: number;
  rating: string;
  review_count: number;
  price_from: number;
  original_price_from: number;
  currency: string;
  address: string;
  lat: number;
  lng: number;
  distance_to_center_km: string;
  beachfront: boolean;
  free_cancellation: boolean;
  breakfast_included: boolean;
  pets_allowed: boolean | null;
  description: string;
  highlights: unknown;
  source: string;
  osm_type: string | null;
  osm_id: string | null;
  source_url: string | null;
  attribution: string | null;
};

type ImageRow = {
  hotel_id: string;
  url: string;
  alt: string;
  sort_order: number;
  source_url: string | null;
  author: string | null;
  license: string | null;
  license_url: string | null;
  is_illustrative: boolean;
};

type AmenityRow = { hotel_id: string; name: string };

type RoomRow = {
  id: string;
  hotel_id: string;
  name: string;
  size_m2: number;
  bed: string;
  max_guests: number;
  view: string | null;
  price: number;
  original_price: number;
  tax_rate: string;
  refundable: boolean;
  breakfast: boolean;
  pay_at_property: boolean;
  rooms_left: number;
  perks: unknown;
  sort_order: number;
};

type RatePlanRow = {
  room_type_id: string;
  name: string;
  price: number;
  refundable: boolean;
  breakfast: boolean;
  pay_at_property: boolean;
  cancellation_deadline: string | null;
  is_default: boolean;
};

type ReviewRow = {
  id: string;
  author: string;
  country: string;
  score: string;
  title: string;
  body: string;
  stay_date: string | Date;
};

function num(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function jsonArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function dateValue(value: string | Date) {
  // pg builds DATE columns at local midnight, so read the calendar day back with the local
  // getters; toISOString() shifts it by the server's UTC offset (28/12 became 27/12 in UTC+7).
  if (value instanceof Date) {
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${value.getFullYear()}-${month}-${day}`;
  }
  return String(value).slice(0, 10);
}

function hotelPolicies(petsAllowed: boolean | null): HotelPolicies {
  return {
    checkIn: "14:00",
    checkOut: "12:00",
    pets: petsAllowed === true ? "Được phép" : "Không được phép",
    children: "Tất cả trẻ em đều được chào đón",
    payment: "Thẻ ngân hàng, tiền mặt",
  };
}

function imageFromRow(row: ImageRow): HotelImage {
  return {
    url: row.url,
    alt: row.alt,
    sortOrder: row.sort_order,
    sourceUrl: row.source_url ?? undefined,
    author: row.author ?? undefined,
    license: row.license ?? undefined,
    licenseUrl: row.license_url ?? undefined,
    isIllustrative: row.is_illustrative,
  };
}

function hotelFromRow(row: HotelRow, images: HotelImage[], amenities: string[]): Hotel {
  // A host can change the policy without rewriting old amenity labels.
  const matchesPolicy = (label: string) => row.pets_allowed === true || label !== "Cho phép thú nuôi";
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    destination: {
      slug: row.destination_slug,
      name: row.destination_name,
      region: row.destination_region,
    },
    type: row.type,
    stars: row.stars,
    rating: num(row.rating),
    reviewCount: row.review_count,
    priceFrom: row.price_from,
    originalPriceFrom: row.original_price_from,
    currency: row.currency,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    distanceToCenterKm: num(row.distance_to_center_km),
    beachfront: row.beachfront,
    freeCancellation: row.free_cancellation,
    breakfastIncluded: row.breakfast_included,
    description: row.description,
    highlights: jsonArray<string>(row.highlights).filter(matchesPolicy),
    images,
    amenities: amenities.filter(matchesPolicy),
    rooms: [],
    reviews: [],
    policies: hotelPolicies(row.pets_allowed),
    source: row.source === "osm" ? "osm" : "synthetic",
    osmType: row.osm_type ?? undefined,
    osmId: row.osm_id ? num(row.osm_id) : undefined,
    sourceUrl: row.source_url ?? undefined,
    attribution: row.attribution ?? undefined,
  };
}

const HOTEL_SELECT = `
  select h.*, d.slug as destination_slug, d.name as destination_name, d.region as destination_region,
         (select (hp.policies -> 'pets') = 'true'::jsonb
          from host_properties hp
          where hp.hotel_id = h.id and hp.status = 'live'
          order by hp.updated_at desc, hp.id desc
          limit 1) as pets_allowed
  from hotels h
  join destinations d on d.id = h.destination_id
`;

export async function getHotelSummaries(): Promise<Hotel[]> {
  const [hotelRows, imageRows, amenityRows] = await Promise.all([
    dbQuery<HotelRow>(`${HOTEL_SELECT} where h.status = 'live' order by h.rating desc, h.review_count desc`),
    dbQuery<ImageRow>(
      "select hotel_id, url, alt, sort_order, source_url, author, license, license_url, is_illustrative from hotel_images order by hotel_id, sort_order",
    ),
    dbQuery<AmenityRow>(
      "select ha.hotel_id, a.name from hotel_amenities ha join amenities a on a.id = ha.amenity_id order by a.name",
    ),
  ]);

  const images = new Map<string, HotelImage[]>();
  for (const row of imageRows) {
    const list = images.get(row.hotel_id) ?? [];
    list.push(imageFromRow(row));
    images.set(row.hotel_id, list);
  }
  const amenities = new Map<string, string[]>();
  for (const row of amenityRows) {
    const list = amenities.get(row.hotel_id) ?? [];
    list.push(row.name);
    amenities.set(row.hotel_id, list);
  }

  return hotelRows.map((row) =>
    hotelFromRow(row, images.get(row.id) ?? [], amenities.get(row.id) ?? []),
  );
}

export async function getHotelFull(slug: string): Promise<Hotel | null> {
  const hotelRows = await dbQuery<HotelRow>(
    `${HOTEL_SELECT} where h.slug = $1 and h.status = 'live' limit 1`,
    [slug],
  );
  const row = hotelRows[0];
  if (!row) return null;

  const [imageRows, amenityRows, roomRows, reviewRows] = await Promise.all([
    dbQuery<ImageRow>(
      "select hotel_id, url, alt, sort_order, source_url, author, license, license_url, is_illustrative from hotel_images where hotel_id = $1 order by sort_order",
      [row.id],
    ),
    dbQuery<AmenityRow>(
      "select ha.hotel_id, a.name from hotel_amenities ha join amenities a on a.id = ha.amenity_id where ha.hotel_id = $1 order by a.name",
      [row.id],
    ),
    dbQuery<RoomRow>(
      "select * from room_types where hotel_id = $1 order by sort_order",
      [row.id],
    ),
    dbQuery<ReviewRow>(
      `select id, author, country, score, title, body, stay_date
       from reviews
       where hotel_id = $1 and hidden = false
       order by created_at desc limit 12`,
      [row.id],
    ),
  ]);

  const roomIds = roomRows.map((room) => room.id);
  const planRows = roomIds.length
    ? await dbQuery<RatePlanRow>(
        "select room_type_id, name, price, refundable, breakfast, pay_at_property, cancellation_deadline, is_default from rate_plans where room_type_id = any($1::uuid[]) order by is_default desc, price",
        [roomIds],
      )
    : [];
  const plans = new Map<string, RatePlan[]>();
  for (const plan of planRows) {
    const list = plans.get(plan.room_type_id) ?? [];
    list.push({
      name: plan.name,
      price: plan.price,
      refundable: plan.refundable,
      breakfast: plan.breakfast,
      payAtProperty: plan.pay_at_property,
      cancellationDeadline: plan.cancellation_deadline,
      isDefault: plan.is_default,
    });
    plans.set(plan.room_type_id, list);
  }

  const rooms: RoomType[] = roomRows.map((room) => ({
    id: room.id,
    name: room.name,
    sizeM2: room.size_m2,
    bed: room.bed,
    maxGuests: room.max_guests,
    view: room.view ?? "",
    price: room.price,
    originalPrice: room.original_price,
    taxRate: num(room.tax_rate, 0.13),
    refundable: room.refundable,
    breakfast: room.breakfast,
    payAtProperty: room.pay_at_property,
    roomsLeft: room.rooms_left,
    perks: jsonArray<string>(room.perks),
    ratePlans: plans.get(room.id) ?? [],
    sortOrder: room.sort_order,
  }));

  const reviews: Review[] = reviewRows.map((review) => ({
    id: review.id,
    author: review.author,
    country: review.country,
    score: num(review.score),
    title: review.title,
    body: review.body,
    stayDate: dateValue(review.stay_date),
  }));

  return {
    ...hotelFromRow(
      row,
      imageRows.map(imageFromRow),
      amenityRows.map((amenity) => amenity.name),
    ),
    rooms,
    reviews,
  };
}

/**
 * Rooms that other guests hold while they pay, as JSON for the availability queries.
 * A hold store outage must not take the search pages down; the booking itself still
 * checks holds strictly.
 */
export async function heldRoomsJson(checkIn: string, checkOut: string) {
  try {
    const held = await getHoldStore().heldCounts(checkIn, checkOut);
    return JSON.stringify(
      [...held].map(([key, quantity]) => {
        const [roomTypeId, date] = key.split("|");
        return { r: roomTypeId, d: date, q: quantity };
      }),
    );
  } catch (error) {
    console.error("[availability] holds unavailable:", error);
    return "[]";
  }
}

export async function getAvailableHotelPrices(
  checkIn: string,
  checkOut: string,
  rooms: number,
  guests: number,
) {
  const hotels = new Map<string, RoomOffer[]>();
  for (const room of await availableRooms(null, checkIn, checkOut)) {
    const options = hotels.get(room.hotel_id) ?? [];
    options.push(room);
    hotels.set(room.hotel_id, options);
  }
  const prices = new Map<string, number>();
  for (const [id, options] of hotels) {
    const offer = roomOffer(options, rooms, guests);
    if (offer) prices.set(id, offer.price);
  }
  return prices;
}

export async function getRoomAvailability(hotelId: string, checkIn: string, checkOut: string) {
  const rows = await availableRooms(hotelId, checkIn, checkOut);
  return Object.fromEntries(rows.map((room) => [room.id, room.roomsLeft]));
}

// Use the same minimum over all nights for search and for the room picker.
async function availableRooms(hotelId: string | null, checkIn: string, checkOut: string) {
  return dbQuery<RoomOffer & { hotel_id: string }>(
    `select rt.hotel_id, rt.id, rt.price, rt.max_guests as "maxGuests",
            greatest(
              0,
              min(
                case when cd.available is false then 0
                     else coalesce(cd.inventory, rt.rooms_left) end
                - coalesce(bk.booked, 0)
              )
            )::int as "roomsLeft"
     from room_types rt
     join hotels h on h.id = rt.hotel_id
     cross join generate_series($2::date, ($3::date - interval '1 day')::date, interval '1 day') d
     left join lateral (
       select cd.available, cd.inventory
       from calendar_days cd
       where cd.room_type_id = rt.id and cd.date = d::date
       limit 1
     ) cd on true
     left join lateral (
       select coalesce(sum(i.quantity), 0)::int
              + coalesce((
                  select sum((e->>'q')::int)::int
                  from jsonb_array_elements($4::jsonb) e
                  where e->>'r' = rt.id::text and e->>'d' = d::date::text
                ), 0) as booked
       from booking_items i
       where i.room_type_id = rt.id
         and i.item_type = 'ROOM' and i.status = 'CONFIRMED'
         and i.check_in <= d::date and i.check_out > d::date
     ) bk on true
     where rt.hotel_id = $1 or ($1 is null and h.status = 'live')
     group by rt.id`,
    [hotelId, checkIn, checkOut, await heldRoomsJson(checkIn, checkOut)],
  );
}

export async function getRoomRate(hotelId: string, roomTypeId: string) {
  const rows = await dbQuery<{
    price: number;
    tax_rate: string;
    max_guests: number;
    rooms_left: number;
  }>(
    "select price, tax_rate, max_guests, rooms_left from room_types where id = $1 and hotel_id = $2 limit 1",
    [roomTypeId, hotelId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    price: row.price,
    taxRate: num(row.tax_rate, 0.13),
    maxGuests: row.max_guests,
    roomsLeft: row.rooms_left,
  };
}

type BookingRow = {
  id: string;
  code: string;
  hotel_name: string;
  hotel_slug: string;
  room_name: string;
  check_in: string | Date;
  check_out: string | Date;
  nights: number;
  guests: number;
  rooms: number;
  total: number;
  status: Booking["status"];
  guest_name: string;
  guest_email: string;
  guest_phone: string | null;
  source: string;
  created_at: string | Date;
  refund_total: number;
  cancelled_at: string | Date | null;
  refundable: boolean;
  expires_at: string | Date | null;
  net_paid: number;
  has_stay: boolean;
  can_cancel: boolean;
  review_id: string | null;
  review_score: string | null;
};

type AccountBooking = Booking & { netPaid: number; hasStay: boolean; canCancel: boolean };

export async function getBookingsForUser(userId: string): Promise<AccountBooking[]> {
  const rows = await dbQuery<BookingRow>(
    `select b.id, b.code, h.name as hotel_name, h.slug as hotel_slug, coalesce(items.room_name, '') as room_name,
            b.check_in, b.check_out, b.nights, b.guests, b.rooms, b.total, b.status,
            b.guest_name, coalesce(b.guest_email, '') as guest_email, b.guest_phone, b.source, b.created_at,
            b.refund_total, b.cancelled_at, b.refundable, b.expires_at,
            coalesce((
              select sum(p.amount - coalesce((select sum(r.amount) from refunds r
                                               where r.payment_id = p.id and r.status = 'SUCCESS'), 0))
              from payments p where p.booking_id = b.id and p.status = 'SUCCESS' and p.settlement = 'applied'
            ), case when b.status in ('confirmed', 'completed', 'partially_cancelled')
                    then greatest(0, b.total - b.refund_total) else 0 end)::float8 as net_paid,
            exists (select 1 from booking_items i where i.booking_id = b.id
                    and i.item_type = 'ROOM' and i.status in ('CONFIRMED', 'COMPLETED')) as has_stay,
            exists (select 1 from booking_items i where i.booking_id = b.id
                    and i.status = 'CONFIRMED' and
                    ((i.item_type = 'ROOM' and i.check_in > (now() at time zone 'Asia/Ho_Chi_Minh')::date)
                     or (i.item_type = 'RIDE' and i.pickup_time > now()))) as can_cancel,
            rv.id as review_id, rv.score as review_score
     from bookings b
     join hotels h on h.id = b.hotel_id
     ${ROOM_SUMMARY_JOIN}
     left join reviews rv on rv.booking_id = b.id
     where b.user_id = $1
     order by b.created_at desc
     limit 100`,
    [userId],
  );

  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    hotelName: row.hotel_name,
    hotelSlug: row.hotel_slug,
    roomName: row.room_name,
    checkIn: dateValue(row.check_in),
    checkOut: dateValue(row.check_out),
    nights: row.nights,
    guests: row.guests,
    rooms: row.rooms,
    total: row.total,
    status: row.status,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    guestPhone: row.guest_phone ?? undefined,
    source: row.source,
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    netPaid: row.net_paid,
    hasStay: row.has_stay,
    canCancel: row.can_cancel,
    refundTotal: row.refund_total,
    refundable: row.refundable,
    expiresAt: row.expires_at
      ? row.expires_at instanceof Date
        ? row.expires_at.toISOString()
        : String(row.expires_at)
      : null,
    reviewId: row.review_id,
    reviewScore: row.review_score === null ? null : Number(row.review_score),
    cancelledAt: row.cancelled_at
      ? row.cancelled_at instanceof Date
        ? row.cancelled_at.toISOString()
        : String(row.cancelled_at)
      : null,
  }));
}
