import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { hasDatabase, withTransaction } from "@/lib/db";
import { getSessionUser } from "@/lib/auth-server";
import { clientIp, originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";
import { slugify } from "@/lib/slug";

export const runtime = "nodejs";

const TYPES = new Set(["hotel", "resort", "apartment", "villa", "homestay", "hostel"]);
const LOCAL_IMAGE = /^\/images\/[A-Za-z0-9._-]+$/;

class HostError extends Error {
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

function stringList(value: unknown, limit: number, maxLength: number) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item))
    .filter((item) => item.length > 0 && item.length <= maxLength)
    .slice(0, limit);
}

type RoomInput = {
  name?: unknown;
  price?: unknown;
  inventory?: unknown;
  maxGuests?: unknown;
};

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  const limit = await rateLimit(`host-property:${clientIp(request)}`, 10, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Host accounts are granted by the admin (see host requests); a customer cannot list a property.
  if (user.role !== "host") {
    return NextResponse.json({ error: "host_required" }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const name = text(body.name);
  const type = text(body.type);
  const address = text(body.address);
  const city = text(body.city);
  const description = text(body.description).slice(0, 5000);
  const images = stringList(body.images, 10, 300).filter((image) => LOCAL_IMAGE.test(image));
  const amenities = stringList(body.amenities, 30, 80);
  const rooms = Array.isArray(body.rooms) ? (body.rooms as RoomInput[]) : [];
  const refundable = body.refundable !== false;
  const breakfast = body.breakfast === true;
  const pets = body.pets === true;

  if (name.length < 3 || name.length > 160) {
    return NextResponse.json({ error: "invalid_name" }, { status: 400 });
  }
  if (!TYPES.has(type)) {
    return NextResponse.json({ error: "invalid_type" }, { status: 400 });
  }
  if (address.length < 5 || address.length > 240) {
    return NextResponse.json({ error: "invalid_address" }, { status: 400 });
  }
  if (city.length < 2 || city.length > 100) {
    return NextResponse.json({ error: "invalid_city" }, { status: 400 });
  }
  if (rooms.length < 1 || rooms.length > 20) {
    return NextResponse.json({ error: "invalid_rooms" }, { status: 400 });
  }
  if (images.length === 0) {
    return NextResponse.json({ error: "missing_images" }, { status: 400 });
  }

  const normalizedRooms = rooms.map((room, index) => ({
    name: text(room.name).slice(0, 120),
    price: Math.round(Number(room.price)),
    inventory: Math.round(Number(room.inventory)),
    maxGuests: Math.round(Number(room.maxGuests) || 2),
    sortOrder: index,
  }));

  for (const room of normalizedRooms) {
    if (!room.name) {
      return NextResponse.json({ error: "invalid_room_name" }, { status: 400 });
    }
    if (!Number.isFinite(room.price) || room.price <= 0 || room.price > 100_000_000) {
      return NextResponse.json({ error: "invalid_room_price" }, { status: 400 });
    }
    if (!Number.isFinite(room.inventory) || room.inventory < 0 || room.inventory > 100) {
      return NextResponse.json({ error: "invalid_room_inventory" }, { status: 400 });
    }
    if (!Number.isFinite(room.maxGuests) || room.maxGuests < 1 || room.maxGuests > 8) {
      return NextResponse.json({ error: "invalid_room_capacity" }, { status: 400 });
    }
  }

  if (!hasDatabase()) {
    return NextResponse.json({ error: "database_unavailable" }, { status: 503 });
  }

  try {
    const property = await withTransaction(async (client) => {
      const destinationRows = await client.query<{
        id: string;
        lat: number;
        lng: number;
      }>(
        `select id, lat, lng from destinations
         where lower(name) = lower($1) or slug = $1 limit 1`,
        [city],
      );
      const destination = destinationRows.rows[0];
      if (!destination) throw new HostError("invalid_city", 400);

      const minPrice = Math.min(...normalizedRooms.map((room) => room.price));
      const hotelId = randomUUID();
      const propertyId = randomUUID();
      const suffix = randomUUID().slice(0, 4);
      const baseSlug = slugify(`${name}-${city}`) || "host-listing";
      const hotelSlug = `${baseSlug}-${suffix}`;
      const propertySlug = `${baseSlug}-${suffix}`;
      const descriptionText =
        description || `${name} là chỗ nghỉ do host đăng và đang chờ SmartBook duyệt.`;
      const policies = { refundable, breakfast, pets };
      const highlights = [
        "Chỗ nghỉ do host đăng",
        ...amenities.slice(0, 4),
      ];

      await client.query(
        `insert into hotels
          (id, slug, name, destination_id, type, stars, rating, review_count, price_from,
           original_price_from, currency, address, lat, lng, distance_to_center_km,
           beachfront, free_cancellation, breakfast_included, description, highlights,
           source, status, attribution)
         values ($1, $2, $3, $4, $5, 3, 0, 0, $6, $6, 'VND', $7,
                 $8, $9, 0, false, $10, $11, $12, $13::jsonb, 'synthetic', 'draft',
                 'Thông tin do host cung cấp')`,
        [
          hotelId,
          hotelSlug,
          name,
          destination.id,
          type,
          minPrice,
          address,
          destination.lat + (Math.random() - 0.5) * 0.02,
          destination.lng + (Math.random() - 0.5) * 0.02,
          refundable,
          breakfast,
          descriptionText,
          JSON.stringify(highlights),
        ],
      );

      await client.query(
        `insert into host_properties
          (id, host_id, hotel_id, name, type, status, address, city, completion,
           description, images, amenities, policies, destination_id, slug)
         values ($1, $2, $3, $4, $5, 'in_review', $6, $7, 100,
                 $8, $9::jsonb, $10::jsonb, $11::jsonb, $12, $13)`,
        [
          propertyId,
          user.id,
          hotelId,
          name,
          type,
          address,
          city,
          descriptionText,
          JSON.stringify(images),
          JSON.stringify(amenities),
          JSON.stringify(policies),
          destination.id,
          propertySlug,
        ],
      );

      for (const image of images) {
        await client.query(
          `insert into hotel_images
            (hotel_id, url, alt, sort_order, author, license, is_illustrative)
           values ($1, $2, $3, $4, 'Host', 'Ảnh minh họa do host chọn', true)`,
          [hotelId, image, `${name} - ảnh ${images.indexOf(image) + 1}`, images.indexOf(image)],
        );
      }

      for (const [index, room] of normalizedRooms.entries()) {
        const roomType = await client.query<{ id: string }>(
          `insert into room_types
            (hotel_id, name, size_m2, bed, max_guests, price, original_price, tax_rate,
             refundable, breakfast, pay_at_property, rooms_left, perks, sort_order)
           values ($1, $2, 25, '1 giường đôi', $3, $4, $4, 0.13,
                   $5, $6, true, $7, '[]'::jsonb, $8)
           returning id`,
          [
            hotelId,
            room.name,
            room.maxGuests,
            room.price,
            refundable,
            breakfast,
            room.inventory,
            index,
          ],
        );

        await client.query(
          `insert into rate_plans
            (room_type_id, name, price, refundable, breakfast, pay_at_property,
             cancellation_deadline, is_default)
           values ($1, 'Giá chuẩn', $2, $3, $4, true, $5, true)`,
          [
            roomType.rows[0].id,
            room.price,
            refundable,
            breakfast,
            refundable ? "48 giờ" : null,
          ],
        );

        await client.query(
          `insert into host_rooms
            (host_property_id, room_type_id, name, price, inventory, max_guests,
             size_m2, bed, refundable, breakfast, pay_at_property, sort_order)
           values ($1, $2, $3, $4, $5, $6, 25, '1 giường đôi', $7, $8, true, $9)`,
          [
            propertyId,
            roomType.rows[0].id,
            room.name,
            room.price,
            room.inventory,
            room.maxGuests,
            refundable,
            breakfast,
            index,
          ],
        );
      }

      for (const amenity of [...new Set(amenities)]) {
        const existing = await client.query<{ id: number }>(
          "select id from amenities where name = $1 limit 1",
          [amenity],
        );
        let amenityId = existing.rows[0]?.id;
        if (!amenityId) {
          const created = await client.query<{ id: number }>(
            `insert into amenities (id, name, category, icon)
             values ((select coalesce(max(id), 0) + 1 from amenities), $1, 'Khác', 'sparkles')
             returning id`,
            [amenity],
          );
          amenityId = created.rows[0].id;
        }
        await client.query(
          "insert into hotel_amenities (hotel_id, amenity_id) values ($1, $2) on conflict do nothing",
          [hotelId, amenityId],
        );
      }

      return { id: propertyId, hotelSlug, status: "in_review" as const };
    });

    return NextResponse.json({ property }, { status: 201 });
  } catch (error) {
    if (error instanceof HostError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/host-properties] insert failed:", error);
    return NextResponse.json({ error: "host_property_failed" }, { status: 500 });
  }
}
