import { NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { getSessionUser } from "@/lib/auth-server";
import { addDaysISO, isValidISODate, todayISO } from "@/lib/format";
import { originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const limit = await rateLimit(`calendar:${user.id}`, 240, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const roomTypeId = text(body.roomTypeId);
  const date = text(body.date);
  const resetInventory = body.resetInventory === true;
  if (resetInventory ? body.available !== undefined : typeof body.available !== "boolean") {
    return NextResponse.json({ error: "invalid_calendar_action" }, { status: 400 });
  }

  if (!UUID.test(roomTypeId)) {
    return NextResponse.json({ error: "invalid_room" }, { status: 400 });
  }
  if (!isValidISODate(date) || date < todayISO() || date > addDaysISO(todayISO(), 365)) {
    return NextResponse.json({ error: "invalid_date" }, { status: 400 });
  }

  try {
    const result = await withTransaction(async (client) => {
      // Serialize changes with reserveRoom and edits to the room's base inventory.
      const rows = await client.query<{ host_id: string; rooms_left: number }>(
        `select hp.host_id, rt.rooms_left
         from room_types rt
         join host_rooms hr on hr.room_type_id = rt.id
         join host_properties hp on hp.id = hr.host_property_id
         where rt.id = $1 limit 1 for update of rt`,
        [roomTypeId],
      );
      const room = rows.rows[0];
      if (!room) return null;
      if (room.host_id !== user.id && user.role !== "admin") {
        throw new Error("forbidden");
      }

      // NULL inherits rooms_left. Old snapshots and intentional overrides (even
      // zero) look alike, so only an explicit reset may clear a stored value.
      type Day = { available: boolean; inventory: number | null };
      const days = resetInventory
        ? await client.query<Day>(
            `update calendar_days set inventory = null
             where room_type_id = $1 and date = $2
             returning available, inventory`,
            [roomTypeId, date],
          )
        : await client.query<Day>(
            `insert into calendar_days (room_type_id, date, available)
             values ($1, $2, $3)
             on conflict (room_type_id, date)
             do update set available = excluded.available
             returning available, inventory`,
            [roomTypeId, date, body.available],
          );

      const available = days.rows[0]?.available ?? true;
      const inventoryOverride = days.rows[0]?.inventory ?? null;
      const inventory = available ? (inventoryOverride ?? room.rooms_left) : 0;
      return { roomTypeId, date, available, inventory, inventoryOverride };
    });

    if (!result) {
      return NextResponse.json({ error: "room_not_found" }, { status: 404 });
    }
    return NextResponse.json({ calendar: result });
  } catch (error) {
    if (error instanceof Error && error.message === "forbidden") {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    console.error("[api/host-calendar] failed:", error);
    return NextResponse.json({ error: "calendar_failed" }, { status: 500 });
  }
}
