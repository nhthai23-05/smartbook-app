import assert from "node:assert/strict";
import path from "node:path";
import dotenv from "dotenv";
import { Client } from "pg";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const hostEmail = process.env.SMOKE_EMAIL;
const hostPassword = process.env.SMOKE_PASSWORD;
const adminEmail = process.env.SMARTBOOK_DEMO_ADMIN_EMAIL;
const adminPassword = process.env.SMARTBOOK_DEMO_ADMIN_PASSWORD;
const connectionString = process.env.DATABASE_URL;

if (!hostEmail || !hostPassword || !adminEmail || !adminPassword || !connectionString) {
  console.error("Cần SMOKE_EMAIL, SMOKE_PASSWORD, admin demo credentials và DATABASE_URL.");
  process.exit(1);
}

const db = new Client({
  connectionString,
  ssl: connectionString.includes("sslmode=") ? undefined : { rejectUnauthorized: false },
});
const run = Date.now();
const calendarDate = new Date();
calendarDate.setUTCDate(calendarDate.getUTCDate() + 20);
const calendarDateISO = calendarDate.toISOString().slice(0, 10);
const checkInDate = new Date();
checkInDate.setUTCDate(checkInDate.getUTCDate() + 30);
const bookingCheckIn = checkInDate.toISOString().slice(0, 10);
const checkOutDate = new Date(checkInDate);
checkOutDate.setUTCDate(checkOutDate.getUTCDate() + 2);
const bookingCheckOut = checkOutDate.toISOString().slice(0, 10);
const bookingKey = `hostflow-${run}`;
let createdBookingId = "";

async function login(email, password) {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, `login failed for ${email}`);
  return (response.headers.getSetCookie().find((item) => item.startsWith("smartbook_session=")) ?? "").split(";")[0];
}

async function api(cookie, pathname, init = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    ...init,
    headers: { "Content-Type": "application/json", Cookie: cookie, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  return { response, data: await response.json().catch(() => ({})) };
}

async function page(cookie, pathname) {
  return fetch(`${BASE}${pathname}`, {
    headers: cookie ? { Cookie: cookie } : {},
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
}

let hostCookie;
let adminCookie;
let property;
let roomTypeId;
let createdCalendarDay = false;
let promotedUserId = "";

try {
  await db.connect();
  hostCookie = await login(hostEmail, hostPassword);
  adminCookie = await login(adminEmail, adminPassword);

  // Only an admin makes a host: a customer account asks for it and the admin approves.
  const roleRow = await db.query("select id, role from users where email = $1", [hostEmail]);
  if (roleRow.rows[0].role === "customer") {
    promotedUserId = roleRow.rows[0].id;
    const asked = await api(hostCookie, "/api/host-requests", {
      method: "POST",
      body: JSON.stringify({
        contactName: "Host Flow", phone: "0912345678", businessName: "Host Flow Co", propertyName: "Host Flow Hotel",
        propertyType: "Khách sạn", city: "Đà Nẵng", address: "88 Bạch Đằng, Hải Châu", roomCount: 5,
      }),
    });
    assert.ok([201, 409].includes(asked.response.status), `host request failed (${asked.response.status})`);
    const open = await db.query("select id from host_requests where user_id = $1 and status = 'PENDING'", [promotedUserId]);
    const approval = await api(adminCookie, `/api/admin/host-requests/${open.rows[0].id}`, {
      method: "POST", body: JSON.stringify({ decision: "approve" }),
    });
    assert.equal(approval.response.status, 200, "the admin approves the host request");
  }

  const existing = await db.query(
    `select hp.id, hp.hotel_id, h.slug as hotel_slug
     from host_properties hp
     join users u on u.id = hp.host_id
     left join hotels h on h.id = hp.hotel_id
     where u.email = $1 and hp.name = 'Sông Hàn Riverside Hotel'
     limit 1`,
    [hostEmail],
  );
  property = existing.rows[0];

  if (!property) {
    const created = await api(hostCookie, "/api/host-properties", {
      method: "POST",
      body: JSON.stringify({
        name: "Sông Hàn Riverside Hotel",
        type: "hotel",
        address: "88 Bạch Đằng, Hải Châu, Đà Nẵng",
        city: "Đà Nẵng",
        description:
          "Khách sạn ven sông Hàn do host đăng thử nghiệm, có phòng view thành phố và bữa sáng.",
        amenities: ["WiFi miễn phí", "Bữa sáng", "Bãi đỗ xe", "Phòng gym"],
        images: ["/images/hotel-city.jpg", "/images/room-deluxe.jpg", "/images/lobby.jpg"],
        refundable: true,
        breakfast: true,
        pets: false,
        rooms: [
          { name: "Deluxe City View", price: 1_350_000, inventory: 4, maxGuests: 2 },
          { name: "Family Suite", price: 2_100_000, inventory: 2, maxGuests: 4 },
        ],
      }),
    });
    assert.equal(created.response.status, 201, JSON.stringify(created.data));
    property = { id: created.data.property.id, hotel_slug: created.data.property.hotelSlug };
    const createdRow = await db.query(
      "select hotel_id from host_properties where id = $1",
      [property.id],
    );
    property.hotel_id = createdRow.rows[0].hotel_id;
    console.log("PASS  host listing created as draft hotel");
  } else {
    console.log("PASS  reusing existing host listing");
  }

  const integrity = await db.query(
    `select
       (select count(*)::int from room_types where hotel_id = $1) as room_types,
       (select count(*)::int from host_rooms where host_property_id = $2 and room_type_id is not null) as linked_rooms,
       (select count(*)::int from hotel_images where hotel_id = $1) as images,
       (select count(*)::int from hotel_amenities where hotel_id = $1) as amenities,
       (select status from hotels where id = $1) as hotel_status`,
    [property.hotel_id, property.id],
  );
  const row = integrity.rows[0];
  assert.equal(row.room_types, 2);
  assert.equal(row.linked_rooms, 2);
  assert.ok(row.images >= 3);
  assert.ok(row.amenities >= 3);
  console.log("PASS  full host data persisted (rooms/images/amenities)");

  const rooms = await db.query(
    "select room_type_id, name from host_rooms where host_property_id = $1 order by sort_order",
    [property.id],
  );
  roomTypeId = rooms.rows[0].room_type_id;
  assert.ok(roomTypeId);

  if (row.hotel_status !== "live") {
    const approved = await api(adminCookie, `/api/admin/host-properties/${property.id}`, {
      method: "PATCH",
      body: JSON.stringify({ action: "approve" }),
    });
    assert.equal(approved.response.status, 200, JSON.stringify(approved.data));
    console.log("PASS  admin approved host listing");
  }

  const publicHotel = await page(null, `/hotel/${property.hotel_slug}`);
  const publicHtml = await publicHotel.text();
  assert.equal(publicHotel.status, 200);
  assert.match(publicHtml, /Sông Hàn Riverside Hotel/);
  console.log("PASS  approved listing is public");

  for (const pathname of ["/host", "/host/properties", "/host/calendar", "/host/reservations", "/host/analytics"]) {
    const response = await page(hostCookie, pathname);
    assert.equal(response.status, 200, `${pathname} status`);
  }
  const propertiesHtml = await (await page(hostCookie, "/host/properties")).text();
  assert.match(propertiesHtml, /Sông Hàn Riverside Hotel/);
  console.log("PASS  host pages render live property data");

  const existingDay = await db.query(
    "select 1 from calendar_days where room_type_id = $1 and date = $2",
    [roomTypeId, calendarDateISO],
  );
  assert.equal(existingDay.rows.length, 0, "refuse to overwrite an existing calendar day");
  const closed = await api(hostCookie, "/api/host-calendar", {
    method: "POST",
    body: JSON.stringify({ roomTypeId, date: calendarDateISO, available: false }),
  });
  assert.equal(closed.response.status, 200, JSON.stringify(closed.data));
  createdCalendarDay = true;
  assert.equal(closed.data.calendar.inventory, 0);
  const closedRow = await db.query(
    "select available, inventory from calendar_days where room_type_id = $1 and date = $2",
    [roomTypeId, calendarDateISO],
  );
  assert.equal(closedRow.rows[0].available, false);
  assert.equal(closedRow.rows[0].inventory, null);

  const opened = await api(hostCookie, "/api/host-calendar", {
    method: "POST",
    body: JSON.stringify({ roomTypeId, date: calendarDateISO, available: true }),
  });
  assert.equal(opened.response.status, 200, JSON.stringify(opened.data));
  const openedRow = await db.query(
    "select available, inventory from calendar_days where room_type_id = $1 and date = $2",
    [roomTypeId, calendarDateISO],
  );
  assert.equal(openedRow.rows[0].available, true);
  assert.equal(openedRow.rows[0].inventory, null, "opening must not snapshot rooms_left");
  console.log("PASS  host calendar persists close/open in DB");

  const booking = await api(hostCookie, "/api/bookings", {
    method: "POST",
    headers: { "Idempotency-Key": bookingKey },
    body: JSON.stringify({
      hotelId: property.hotel_id,
      roomTypeId,
      checkIn: bookingCheckIn,
      checkOut: bookingCheckOut,
      guests: 2,
      rooms: 1,
      guestName: "Host Flow Guest",
      guestEmail: hostEmail,
    }),
  });
  assert.equal(booking.response.status, 201, JSON.stringify(booking.data));
  createdBookingId = booking.data.booking.id;
  const reservationsHtml = await (await page(hostCookie, "/host/reservations")).text();
  assert.match(reservationsHtml, new RegExp(booking.data.booking.code));
  console.log("PASS  new host listing is bookable and appears in host reservations");

  const pause = await api(hostCookie, `/api/host-properties/${property.id}/status`, {
    method: "POST",
    body: JSON.stringify({ action: "pause" }),
  });
  assert.equal(pause.response.status, 200, JSON.stringify(pause.data));
  const pausedHotel = await page(null, `/hotel/${property.hotel_slug}`);
  assert.equal(pausedHotel.status, 404);
  const resume = await api(hostCookie, `/api/host-properties/${property.id}/status`, {
    method: "POST",
    body: JSON.stringify({ action: "resume" }),
  });
  assert.equal(resume.response.status, 200, JSON.stringify(resume.data));
  const liveHotel = await page(null, `/hotel/${property.hotel_slug}`);
  assert.equal(liveHotel.status, 200);
  console.log("PASS  host pause/resume controls public visibility");

  const audit = await db.query(
    "select action from admin_audit_log where entity_id = $1 order by created_at desc limit 1",
    [property.id],
  );
  assert.equal(audit.rows[0]?.action, "host_property_approve");
  console.log("PASS  admin action recorded in audit log");

  console.log("\nHost flow suite passed.");
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (createdBookingId) {
    await db.query("delete from bookings where id = $1", [createdBookingId]).catch(() => {});
  }
  if (createdCalendarDay) {
    await db.query(
      "delete from calendar_days where room_type_id = $1 and date = $2 and inventory is null",
      [roomTypeId, calendarDateISO],
    ).catch(() => {});
  }
  if (promotedUserId) {
    // Put the account back as it was, so the other suites still see a plain customer.
    await db.query("update users set role = 'customer' where id = $1 and role = 'host'", [promotedUserId]).catch(() => {});
    await db.query("delete from host_requests where user_id = $1", [promotedUserId]).catch(() => {});
  }
  await db.end().catch(() => {});
}
