import assert from "node:assert/strict";
import path from "node:path";
import dotenv from "dotenv";
import { Client } from "pg";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;
const connectionString = process.env.DATABASE_URL;

if (!email || !password || !connectionString) {
  console.error("Cần SMOKE_EMAIL, SMOKE_PASSWORD và DATABASE_URL.");
  process.exit(1);
}

const checkIn = "2028-01-15";
const checkOut = "2028-01-17";
const run = Date.now();
const keys = {
  first: `integrity-${run}-first`,
  second: `integrity-${run}-second`,
  raceA: `integrity-${run}-race-a`,
  raceB: `integrity-${run}-race-b`,
};
const createdKeys = Object.values(keys);

let cookie = "";
let bookingId = "";
let raceBookingId = "";
const db = new Client({
  connectionString,
  ssl: connectionString.includes("sslmode=") ? undefined : { rejectUnauthorized: false },
});

async function api(pathname, init = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      // Local release runs share one server. Simulate a separate test client behind the local proxy.
      ...(["localhost", "127.0.0.1"].includes(new URL(BASE).hostname)
        ? { "X-Forwarded-For": "192.0.2.42" }
        : {}),
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  return { response, data: await response.json().catch(() => ({})) };
}

function payload(room, overrides = {}) {
  return {
    hotelId: room.hotel_id,
    roomTypeId: room.room_type_id,
    checkIn,
    checkOut,
    guests: 2,
    rooms: 1,
    guestName: "Integrity Tester",
    guestEmail: email,
    ...overrides,
  };
}

let room;
try {
  await db.connect();

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200, "login failed");
  cookie = (login.headers.getSetCookie().find((item) => item.startsWith("smartbook_session=")) ?? "").split(";")[0];
  assert.ok(cookie, "session cookie missing");

  const roomResult = await db.query(
    `select rt.id as room_type_id, rt.hotel_id, h.slug, rt.rooms_left
     from room_types rt
     join hotels h on h.id = rt.hotel_id
     where rt.rooms_left = 1 and h.status = 'live'
       and not exists (
         select 1 from booking_items i
         where i.room_type_id = rt.id and i.status in ('PENDING','CONFIRMED')
           and i.check_in < $2::date and i.check_out > $1::date
       )
       and not exists (
         select 1 from calendar_days cd
         where cd.room_type_id = rt.id and cd.date >= $1::date and cd.date < $2::date
       )
     limit 1`,
    [checkIn, checkOut],
  );
  room = roomResult.rows[0];
  assert.ok(room, "no room with inventory 1 available for test dates");

  console.log(`Target: ${room.slug} / ${room.room_type_id}`);

  const first = await api("/api/bookings", {
    method: "POST",
    headers: { "Idempotency-Key": keys.first },
    body: JSON.stringify(payload(room)),
  });
  assert.equal(first.response.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.booking.rooms, 1);
  assert.equal(first.data.booking.status, "pending_payment", "rooms are held until confirmed");
  assert.ok(first.data.booking.expiresAt, "hold deadline is returned");
  assert.equal(first.data.booking.items.length, 1);
  bookingId = first.data.booking.id;
  console.log("PASS  first booking created and rooms held (201)");

  const retry = await api("/api/bookings", {
    method: "POST",
    headers: { "Idempotency-Key": keys.first },
    body: JSON.stringify(payload(room)),
  });
  assert.equal(retry.response.status, 200);
  assert.equal(retry.data.duplicate, true);
  assert.equal(retry.data.booking.id, bookingId);
  console.log("PASS  idempotent retry returns same booking (200)");

  const second = await api("/api/bookings", {
    method: "POST",
    headers: { "Idempotency-Key": keys.second },
    body: JSON.stringify(payload(room)),
  });
  assert.equal(second.response.status, 409, JSON.stringify(second.data));
  assert.equal(second.data.error, "not_available");
  assert.equal(second.data.availableRooms, 0);
  console.log(`PASS  overbook blocked for ${second.data.date} (409)`);

  // UC-03: open the payment page, then the "bank" reports the result by itself.
  const pay = await api(`/api/bookings/${bookingId}/pay`, { method: "POST", body: "{}" });
  assert.equal(pay.response.status, 200, JSON.stringify(pay.data));
  assert.equal(pay.data.payment.amount, first.data.booking.total, "locked price");
  const gatewayParams = Object.fromEntries(new URL(pay.data.payment.paymentUrl).searchParams);
  const bank = (extra = {}) => api("/api/payments/mock/complete", {
    method: "POST",
    body: JSON.stringify({ ...gatewayParams, result: "success", ...extra }),
  });
  const forged = await bank({ token: "0".repeat(64) });
  assert.equal(forged.response.status, 400, "an unsigned notification is refused");
  const tampered = await bank({ amount: "1" });
  assert.equal(tampered.response.status, 400);
  const stillHeld = await db.query("select status from bookings where id = $1", [bookingId]);
  assert.equal(stillHeld.rows[0].status, "pending_payment", "the browser alone confirms nothing");
  const confirm = await bank({ providerTxnId: `INT-${run}` });
  assert.equal(confirm.response.status, 200, JSON.stringify(confirm.data));
  assert.equal(confirm.data.result.status, "processed");
  assert.equal(confirm.data.result.outcome, "confirmed");
  const confirmAgain = await bank({ providerTxnId: `INT-${run}` });
  assert.equal(confirmAgain.data.result.status, "duplicate", "a repeated callback is harmless");
  const confirmed = await db.query("select status from bookings where id = $1", [bookingId]);
  assert.equal(confirmed.rows[0].status, "confirmed");
  const payRow = await db.query("select status, settlement, amount from payments where booking_id = $1", [bookingId]);
  assert.deepEqual(payRow.rows.map((row) => [row.status, row.settlement]), [["SUCCESS", "applied"]]);
  console.log("PASS  payment callback confirms the booking, forged and repeated callbacks are harmless");

  const cancel = await api(`/api/bookings/${bookingId}/cancel`, {
    method: "POST",
    body: JSON.stringify({ reason: "integrity test" }),
  });
  assert.equal(cancel.response.status, 200, JSON.stringify(cancel.data));
  assert.equal(cancel.data.booking.status, "cancelled");
  assert.equal(cancel.data.booking.refundTotal, first.data.booking.total);
  const refundRow = await db.query("select amount, status, kind from refunds where booking_id = $1", [bookingId]);
  assert.deepEqual(refundRow.rows.map((row) => [row.kind, row.amount, row.status]), [["cancellation", first.data.booking.total, "SUCCESS"]]);
  console.log("PASS  cancellation frees booking and refunds 100% to the payment");

  const reCancel = await api(`/api/bookings/${bookingId}/cancel`, {
    method: "POST",
    body: "{}",
  });
  assert.equal(reCancel.response.status, 409);
  assert.equal(reCancel.data.error, "already_cancelled");
  console.log("PASS  double cancellation blocked (409)");

  const [raceA, raceB] = await Promise.all([
    api("/api/bookings", {
      method: "POST",
      headers: { "Idempotency-Key": keys.raceA },
      body: JSON.stringify(payload(room)),
    }),
    api("/api/bookings", {
      method: "POST",
      headers: { "Idempotency-Key": keys.raceB },
      body: JSON.stringify(payload(room)),
    }),
  ]);
  const statuses = [raceA.response.status, raceB.response.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409], `expected one winner, got ${statuses.join("/")}`);
  raceBookingId = raceA.response.status === 201 ? raceA.data.booking.id : raceB.data.booking.id;
  console.log("PASS  concurrent requests produce exactly one booking");

  // The winner still only holds the room; giving the booking up must free it at once.
  const raceCancel = await api(`/api/bookings/${raceBookingId}/cancel`, {
    method: "POST",
    body: JSON.stringify({ reason: "integrity cleanup" }),
  });
  assert.equal(raceCancel.response.status, 200);
  assert.equal(raceCancel.data.booking.refundTotal, 0, "nothing was paid for a pending booking");
  const reuse = await api("/api/bookings", {
    method: "POST",
    headers: { "Idempotency-Key": keys.second },
    body: JSON.stringify(payload(room)),
  });
  assert.equal(reuse.response.status, 201, "released room can be held again");
  const reuseCancel = await api(`/api/bookings/${reuse.data.booking.id}/cancel`, { method: "POST", body: "{}" });
  assert.equal(reuseCancel.response.status, 200);
  console.log("PASS  cancelling a pending booking releases its hold");

  const events = await db.query(
    `select event_type from booking_events where booking_id = any($1::uuid[]) order by created_at`,
    [[bookingId, raceBookingId]],
  );
  const types = events.rows.map((row) => row.event_type);
  assert.ok(types.includes("created"));
  assert.ok(types.includes("cancelled"));
  assert.ok(types.includes("payment_success") && types.includes("refund_success"));
  console.log("PASS  booking event log records create/cancel");

  const notifications = await db.query(
    `select template from notification_outbox where booking_id = any($1::uuid[])`,
    [[bookingId, raceBookingId]],
  );
  const templates = new Set(notifications.rows.map((row) => row.template));
  assert.ok(templates.has("booking_confirmed"));
  assert.ok(templates.has("booking_cancelled"));
  assert.ok(templates.has("refund_issued"));
  console.log("PASS  email outbox queues confirmation and cancellation");

  console.log("\nBooking integrity suite passed.");
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (db) {
    try {
      await db.query(
        `delete from refunds where booking_id in (select id from bookings where idempotency_key = any($1::text[]))`,
        [createdKeys],
      );
      await db.query(
        `delete from payments where booking_id in (select id from bookings where idempotency_key = any($1::text[]))`,
        [createdKeys],
      );
      await db.query(
        `delete from bookings where idempotency_key = any($1::text[])`,
        [createdKeys],
      );
    } catch {
      // Best-effort cleanup.
    }
    await db.end().catch(() => {});
  }
}
