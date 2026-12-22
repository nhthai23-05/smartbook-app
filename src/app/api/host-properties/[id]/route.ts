import { NextResponse } from "next/server";
import { withTransaction, hasDatabase } from "@/lib/db";
import { getSessionUser } from "@/lib/auth-server";
import { originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class HostEditError extends Error {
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

type RoomInput = {
  id?: unknown;
  name?: unknown;
  price?: unknown;
  inventory?: unknown;
  maxGuests?: unknown;
};

function normalizeRooms(value: unknown) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) {
    throw new HostEditError("invalid_rooms", 400);
  }
  return (value as RoomInput[]).map((room) => {
    const id = text(room.id);
    const name = text(room.name).slice(0, 120);
    const price = Math.round(Number(room.price));
    const inventory = Math.round(Number(room.inventory));
    const maxGuests = Math.round(Number(room.maxGuests) || 2);
    if (!UUID.test(id)) throw new HostEditError("invalid_room_id", 400);
    if (!name) throw new HostEditError("invalid_room_name", 400);
    if (!Number.isFinite(price) || price <= 0 || price > 100_000_000) {
      throw new HostEditError("invalid_room_price", 400);
    }
    if (!Number.isFinite(inventory) || inventory < 0 || inventory > 100) {
      throw new HostEditError("invalid_room_inventory", 400);
    }
    if (maxGuests < 1 || maxGuests > 8) {
      throw new HostEditError("invalid_room_capacity", 400);
    }
    return { id, name, price, inventory, maxGuests };
  });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const limit = await rateLimit(`host-edit:${user.id}`, 60, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid_property_id" }, { status: 400 });
  if (!hasDatabase()) return NextResponse.json({ error: "database_unavailable" }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const name = body.name === undefined ? undefined : text(body.name);
  const address = body.address === undefined ? undefined : text(body.address);
  const description =
    body.description === undefined ? undefined : text(body.description).slice(0, 5000);
  const refundable = typeof body.refundable === "boolean" ? body.refundable : undefined;
  const breakfast = typeof body.breakfast === "boolean" ? body.breakfast : undefined;
  const pets = typeof body.pets === "boolean" ? body.pets : undefined;
  const rooms = body.rooms === undefined ? undefined : normalizeRooms(body.rooms);

  if (name !== undefined && (name.length < 3 || name.length > 160)) {
    return NextResponse.json({ error: "invalid_name" }, { status: 400 });
  }
  if (address !== undefined && (address.length < 5 || address.length > 240)) {
    return NextResponse.json({ error: "invalid_address" }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      const rows = await client.query<{
        host_id: string;
        hotel_id: string | null;
        status: string;
        policies: unknown;
      }>(
        `select host_id, hotel_id, status, policies
         from host_properties where id = $1 for update`,
        [id],
      );
      const property = rows.rows[0];
      if (!property) throw new HostEditError("property_not_found", 404);
      if (property.host_id !== user.id && user.role !== "admin") {
        throw new HostEditError("forbidden", 403);
      }

      const existingPolicies =
        property.policies && typeof property.policies === "object"
          ? (property.policies as Record<string, unknown>)
          : {};
      const nextPolicies = {
        ...existingPolicies,
        ...(refundable === undefined ? {} : { refundable }),
        ...(breakfast === undefined ? {} : { breakfast }),
        ...(pets === undefined ? {} : { pets }),
      };

      await client.query(
        `update host_properties
         set name = coalesce($2, name),
             address = coalesce($3, address),
             description = coalesce($4, description),
             policies = $5::jsonb,
             status = case when status in ('draft','rejected') then 'in_review' else status end
         where id = $1`,
        [id, name ?? null, address ?? null, description ?? null, JSON.stringify(nextPolicies)],
      );

      if (property.hotel_id) {
        await client.query(
          `update hotels
           set name = coalesce($2, name),
               address = coalesce($3, address),
               description = coalesce($4, description),
               free_cancellation = $5,
               breakfast_included = $6
           where id = $1`,
          [
            property.hotel_id,
            name ?? null,
            address ?? null,
            description ?? null,
            nextPolicies.refundable !== false,
            nextPolicies.breakfast === true,
          ],
        );
      }

      if (rooms) {
        for (const [index, room] of rooms.entries()) {
          const roomRows = await client.query<{ room_type_id: string | null }>(
            `update host_rooms
             set name = $3, price = $4, inventory = $5, max_guests = $6, sort_order = $7
             where id = $1 and host_property_id = $2
             returning room_type_id`,
            [room.id, id, room.name, room.price, room.inventory, room.maxGuests, index],
          );
          const roomTypeId = roomRows.rows[0]?.room_type_id;
          if (roomTypeId) {
            await client.query(
              `update room_types
               set name = $2, price = $3, original_price = greatest(original_price, $3),
                   rooms_left = $4, max_guests = $5, sort_order = $6
               where id = $1`,
              [roomTypeId, room.name, room.price, room.inventory, room.maxGuests, index],
            );
          }
        }

        if (property.hotel_id) {
          const stats = await client.query<{ min_price: number; min_original: number }>(
            `select min(price)::int as min_price, min(original_price)::int as min_original
             from room_types where hotel_id = $1`,
            [property.hotel_id],
          );
          if (stats.rows[0]) {
            await client.query(
              `update hotels
               set price_from = $2::int,
                   original_price_from = greatest($2::int, $3::int)
               where id = $1`,
              [property.hotel_id, stats.rows[0].min_price, stats.rows[0].min_original],
            );
          }
        }
      }

      const updated = await client.query<{ status: string }>(
        "select status from host_properties where id = $1",
        [id],
      );
      return updated.rows[0];
    });

    return NextResponse.json({ property: { id, status: result.status } });
  } catch (error) {
    if (error instanceof HostEditError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/host-properties/:id] update failed:", error);
    return NextResponse.json({ error: "update_failed" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid_property_id" }, { status: 400 });

  try {
    const deleted = await withTransaction(async (client) => {
      const rows = await client.query<{ host_id: string; hotel_id: string | null; status: string }>(
        "select host_id, hotel_id, status from host_properties where id = $1 for update",
        [id],
      );
      const property = rows.rows[0];
      if (!property) throw new HostEditError("property_not_found", 404);
      if (property.host_id !== user.id && user.role !== "admin") {
        throw new HostEditError("forbidden", 403);
      }
      if (!["draft", "rejected"].includes(property.status)) {
        throw new HostEditError("property_not_deletable", 409);
      }

      if (property.hotel_id) {
        const bookings = await client.query<{ count: number }>(
          "select count(*)::int as count from bookings where hotel_id = $1",
          [property.hotel_id],
        );
        if ((bookings.rows[0]?.count ?? 0) > 0) {
          throw new HostEditError("property_has_bookings", 409);
        }
        await client.query("delete from hotels where id = $1", [property.hotel_id]);
      }
      await client.query("delete from host_properties where id = $1", [id]);
      return true;
    });

    return NextResponse.json({ deleted });
  } catch (error) {
    if (error instanceof HostEditError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/host-properties/:id] delete failed:", error);
    return NextResponse.json({ error: "delete_failed" }, { status: 500 });
  }
}
