// Multi-room bookings, holds, partial cancellation and the booking_items backfill, on
// disposable PostgreSQL (PGlite) with the real migrations. With REDIS_URL set, the
// booking scenarios also run against real Redis. Run: node scripts/test-booking-items.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { createLoader } from "./lib/load-ts.mjs";

const migrations = new URL("../supabase/migrations/", import.meta.url);
const files = readdirSync(migrations).filter((name) => /^\d+.*\.sql$/.test(name)).sort();
const run = (pg, file) => pg.exec(readFileSync(new URL(file, migrations), "utf8"));

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// ------------------------------------------------------------------ backfill
{
  const pg = new PGlite();
  try {
    await pg.exec("create role anon nologin; create role authenticated nologin;");
    for (const file of files.filter((name) => name < "0013")) await run(pg, file);
    await pg.exec(`
      insert into destinations (slug, name, region, lat, lng) values ('d', 'D', 'R', 1, 1);
      insert into users (email, full_name) values ('legacy@example.invalid', 'Legacy');
    `);
    const ids = (await pg.query(`
      select (select id from hotels limit 1) as hotel, (select id from users limit 1) as owner`)).rows[0];
    const hotel = (await pg.query(
      `insert into hotels (slug, name, destination_id, type, stars, rating, address, lat, lng, description, price_from, original_price_from)
       values ('legacy', 'Legacy', (select id from destinations limit 1), 'hotel', 3, 8, 'x', 1, 1, 'x', 100, 100)
       returning id`)).rows[0].id;
    const room = (await pg.query(
      `insert into room_types (hotel_id, name, size_m2, bed, price, original_price, rooms_left, max_guests, tax_rate, refundable)
       values ($1, 'Legacy room', 20, 'Double', 1000, 1000, 3, 2, 0.1, true) returning id`, [hotel])).rows[0].id;
    void ids;
    const owner = (await pg.query("select id from users limit 1")).rows[0].id;
    for (const [code, status] of [["L1", "pending"], ["L2", "confirmed"], ["L3", "cancelled"], ["L4", "completed"]]) {
      await pg.query(
        `insert into bookings (code, user_id, hotel_id, room_type_id, check_in, check_out, nights, guests, rooms,
                               room_total, tax_total, total, status, guest_name, guest_email)
         values ($1, $2, $3, $4, '2027-01-10', '2027-01-12', 2, 2, 2, 4000, 400, 4400, $5, 'G', 'g@example.invalid')`,
        [code, owner, hotel, room, status],
      );
    }
    await run(pg, files.find((name) => name.startsWith("0013")));
    const items = (await pg.query(
      `select b.code, b.status as booking, i.status as item, i.quantity, i.unit_price, i.line_total, i.tax_total
       from bookings b join booking_items i on i.booking_id = b.id order by b.code`)).rows;
    assert.deepEqual(items.map((row) => [row.code, row.booking, row.item]), [
      ["L1", "confirmed", "CONFIRMED"], // old pending bookings were pay-at-property and counted
      ["L2", "confirmed", "CONFIRMED"],
      ["L3", "cancelled", "CANCELLED"],
      ["L4", "completed", "COMPLETED"],
    ]);
    assert.equal(items[0].quantity, 2);
    assert.equal(items[0].unit_price, 1000, "per room per night");
    assert.equal(items[0].line_total, 4000);
    assert.equal(items[0].tax_total, 400);
    await assert.rejects(pg.query("update bookings set status = 'pending' where code = 'L1'"), /check/i);
    console.log("PASS  booking_items backfill and new lifecycle states");
  } finally {
    await pg.close();
  }
}

// ------------------------------------------------------------------ scenarios
async function scenarios(label, store) {
  const pg = new PGlite();
  try {
    await pg.exec("create role anon nologin; create role authenticated nologin;");
    for (const file of files) await run(pg, file);
    await pg.exec(`insert into destinations (slug, name, region, lat, lng) values ('d', 'D', 'R', 1, 1);`);
    const user = async (name) => (await pg.query(
      "insert into users (email, full_name, role) values ($1, $2, 'customer') returning id",
      [`${name}@example.invalid`, name])).rows[0].id;
    const [one, two, three] = [await user("one"), await user("two"), await user("three")];
    const makeHotel = async (slug) => (await pg.query(
      `insert into hotels (slug, name, destination_id, type, stars, rating, address, lat, lng, description, price_from, original_price_from)
       values ($1, $1, (select id from destinations limit 1), 'hotel', 3, 8, 'x', 1, 1, 'x', 100, 100) returning id`, [slug])).rows[0].id;
    const makeRoom = async (hotel, name, price, stock, guests, refundable = true) => (await pg.query(
      `insert into room_types (hotel_id, name, size_m2, bed, price, original_price, rooms_left, max_guests, tax_rate, refundable)
       values ($1, $2, 20, 'Double', $3, $3, $4, $5, 0.1, $6) returning id`, [hotel, name, price, stock, guests, refundable])).rows[0].id;
    const hotel = await makeHotel("scenario");
    const other = await makeHotel("other");
    const roomA = await makeRoom(hotel, "Room A", 1000, 2, 2);
    const roomB = await makeRoom(hotel, "Room B", 3000, 1, 4);
    const roomC = await makeRoom(other, "Room C", 500, 1, 2);

    const clock = { now: Date.now() };
    const loader = createLoader({ overrides: {} });
    const holdTypes = loader.load("src/lib/holds/types.ts");
    const failing = { failed: false };
    const guarded = new Proxy(store, {
      get(target, property) {
        if (failing.failed && property === "holdAll") {
          return async () => { throw new holdTypes.HoldStoreUnavailableError(); };
        }
        return target[property];
      },
    });
    const { load } = createLoader({
      overrides: {
        "./db": { dbQuery: async (sql, args) => (await pg.query(sql, args)).rows, withTransaction: (fn) => pg.transaction(fn) },
        "./holds": { ...holdTypes, getHoldStore: () => guarded },
      },
    });
    const booking = load("src/lib/booking.ts");
    void clock;

    const checkIn = day(60);
    const checkOut = day(62);
    const request = (userId, rooms, extra = {}) => ({
      userId, hotelId: hotel, rooms, checkIn, checkOut, guests: 2,
      guest: { name: "Guest", email: "g@example.invalid", phone: null, requests: null, arrivalTime: null },
      idempotencyKey: null, ...extra,
    });
    const bookingRows = async () => (await pg.query("select count(*)::int as n from bookings")).rows[0].n;

    // Two room types in one booking, priced together.
    const first = await booking.createHeldBooking(request(one, [
      { roomTypeId: roomA, quantity: 2 }, { roomTypeId: roomB, quantity: 1 },
    ], { guests: 6 }));
    assert.equal(first.duplicate, false);
    assert.equal(first.row.status, "pending_payment");
    assert.equal(first.row.rooms, 3);
    assert.equal(first.row.room_total, (1000 * 2 + 3000) * 2, "two nights");
    assert.equal(first.row.total, Math.round((1000 * 2 + 3000) * 2 * 1.1));
    const items = await booking.loadBookingItems(first.row.id);
    assert.deepEqual(items.map((item) => [item.roomName, item.quantity, item.status]), [
      ["Room A", 2, "PENDING"], ["Room B", 1, "PENDING"],
    ]);
    assert.equal((await store.checkActive(first.row.id)).holdIds.length, 2, `${label}: one hold per room type`);
    assert.ok(first.row.expires_at, "booking carries the hold deadline");

    // While a request for A and B is refused because B is taken, A must stay free.
    await booking.cancelBookingItems({ bookingId: first.row.id, user: { id: one, role: "customer" }, reason: null });
    assert.equal((await store.checkActive(first.row.id)).active, false, `${label}: cancelling a pending booking releases the hold`);
    const holdingB = await booking.createHeldBooking(request(one, [{ roomTypeId: roomB, quantity: 1 }]));
    const before = await bookingRows();
    await assert.rejects(
      booking.createHeldBooking(request(two, [{ roomTypeId: roomA, quantity: 1 }, { roomTypeId: roomB, quantity: 1 }])),
      (error) => error.code === "not_available" && error.status === 409 && error.details.roomTypeId === roomB,
    );
    assert.equal(await bookingRows(), before, "a refused hold saves no booking");
    const heldNow = await store.heldCounts(checkIn, checkOut);
    assert.equal(heldNow.get(`${roomA}|${checkIn}`), undefined, `${label}: nothing of room A was held`);
    await booking.cancelBookingItems({ bookingId: holdingB.row.id, user: { id: one, role: "customer" }, reason: null });
    const afterRelease = await booking.createHeldBooking(request(two, [{ roomTypeId: roomA, quantity: 2 }]));
    assert.equal(afterRelease.row.rooms, 2, "rooms are free once the first hold is released");
    await booking.cancelBookingItems({ bookingId: afterRelease.row.id, user: { id: two, role: "customer" }, reason: null });

    // Validation.
    await assert.rejects(booking.createHeldBooking(request(one, [{ roomTypeId: roomC, quantity: 1 }])), { code: "room_not_found", status: 404 });
    await assert.rejects(booking.createHeldBooking(request(one, [{ roomTypeId: roomA, quantity: 1 }], { guests: 5 })), { code: "guest_capacity_exceeded" });
    await assert.rejects(booking.createHeldBooking(request(one, [{ roomTypeId: roomA, quantity: 501 }])), { code: "invalid_occupancy" });

    // Idempotency: a retry returns the same booking and holds nothing more.
    const key = `key-${randomUUID()}`;
    const keyed = await booking.createHeldBooking(request(one, [{ roomTypeId: roomA, quantity: 1 }], { idempotencyKey: key }));
    const retry = await booking.createHeldBooking(request(one, [{ roomTypeId: roomA, quantity: 1 }], { idempotencyKey: key }));
    assert.equal(retry.duplicate, true);
    assert.equal(retry.row.id, keyed.row.id);
    await booking.cancelBookingItems({ bookingId: keyed.row.id, user: { id: one, role: "customer" }, reason: null });

    // Racing guests for the single room B: exactly one wins.
    const racers = await Promise.allSettled([one, two, three, one].map((id) =>
      booking.createHeldBooking(request(id, [{ roomTypeId: roomB, quantity: 1 }]))));
    assert.equal(racers.filter((result) => result.status === "fulfilled").length, 1, `${label}: one racer wins`);
    const winner = racers.find((result) => result.status === "fulfilled").value;
    assert.ok(racers.filter((r) => r.status === "rejected").every((r) => r.reason.code === "not_available"));

    // Paying turns the hold into booked rooms, and partial cancellation works per item.
    const wide = await booking.cancelBookingItems({ bookingId: winner.row.id, user: { id: winner.row.user_id, role: "customer" }, reason: null });
    assert.equal(wide.status, "cancelled");
    const mixed = await booking.createHeldBooking(request(one, [
      { roomTypeId: roomA, quantity: 1 }, { roomTypeId: roomB, quantity: 1 },
    ]));
    const paid = await booking.confirmBooking(mixed.row.id, { ownerId: one });
    assert.equal(paid.outcome, "confirmed");
    assert.equal(paid.row.status, "confirmed");
    assert.equal((await store.checkActive(mixed.row.id)).active, false, `${label}: hold dropped after payment`);
    const confirmedItems = await booking.loadBookingItems(mixed.row.id);
    assert.ok(confirmedItems.every((item) => item.status === "CONFIRMED"));
    const caps = await pg.transaction((tx) => booking.roomCapacities(tx, [roomA, roomB], checkIn, checkOut));
    assert.deepEqual([caps.get(roomA)[checkIn], caps.get(roomB)[checkIn]], [1, 0], "paid rooms reduce stock");

    const lineB = confirmedItems.find((item) => item.roomName === "Room B");
    await assert.rejects(
      booking.cancelBookingItems({ bookingId: mixed.row.id, user: { id: two, role: "customer" }, reason: null }),
      { code: "forbidden" },
    );
    await assert.rejects(
      booking.cancelBookingItems({ bookingId: mixed.row.id, user: { id: one, role: "customer" }, reason: null, itemIds: [randomUUID()] }),
      { code: "item_not_cancellable" },
    );
    const partial = await booking.cancelBookingItems({
      bookingId: mixed.row.id, user: { id: one, role: "customer" }, reason: "only B", itemIds: [lineB.id],
    });
    assert.equal(partial.status, "partially_cancelled");
    assert.equal(partial.refund_total, lineB.lineTotal + lineB.taxTotal, "full refund of the cancelled item only");
    const afterPartial = await pg.transaction((tx) => booking.roomCapacities(tx, [roomA, roomB], checkIn, checkOut));
    assert.deepEqual([afterPartial.get(roomA)[checkIn], afterPartial.get(roomB)[checkIn]], [1, 1], "only B is freed");
    const rest = await booking.cancelBookingItems({ bookingId: mixed.row.id, user: { id: one, role: "customer" }, reason: null });
    assert.equal(rest.status, "cancelled");
    const lineA = confirmedItems.find((item) => item.roomName === "Room A");
    assert.equal(rest.refund_total, lineA.lineTotal + lineA.taxTotal + lineB.lineTotal + lineB.taxTotal);
    await assert.rejects(
      booking.cancelBookingItems({ bookingId: mixed.row.id, user: { id: one, role: "customer" }, reason: null }),
      { code: "already_cancelled" },
    );
    const events = (await pg.query("select event_type from booking_events where booking_id = $1 order by id", [mixed.row.id])).rows.map((row) => row.event_type);
    assert.deepEqual(events, ["created", "confirmed", "partially_cancelled", "cancelled"]);
    const outbox = (await pg.query("select template from notification_outbox where booking_id = $1 order by id", [mixed.row.id])).rows.map((row) => row.template);
    assert.deepEqual(outbox, ["booking_confirmed", "booking_cancelled", "booking_cancelled"]);

    // A hold store outage must stop the booking and leave nothing behind.
    failing.failed = true;
    const count = await bookingRows();
    await assert.rejects(booking.createHeldBooking(request(one, [{ roomTypeId: roomA, quantity: 1 }])), { code: "hold_store_unavailable", status: 503 });
    assert.equal(await bookingRows(), count);
    failing.failed = false;

    // Past check-in: no cancellation of a paid booking.
    const soon = await booking.createHeldBooking(request(one, [{ roomTypeId: roomA, quantity: 1 }]));
    await booking.confirmBooking(soon.row.id);
    await pg.query("update bookings set check_in = current_date - 1, check_out = current_date + 1 where id = $1", [soon.row.id]);
    await pg.query("update booking_items set check_in = current_date - 1, check_out = current_date + 1 where booking_id = $1", [soon.row.id]);
    await assert.rejects(
      booking.cancelBookingItems({ bookingId: soon.row.id, user: { id: one, role: "customer" }, reason: null }),
      { code: "cannot_cancel_after_checkin" },
    );
    console.log(`PASS  multi-room booking, holds, payment, partial cancellation and outage (${label})`);
  } finally {
    await pg.close();
  }
}

// ------------------------------------------------------------------ refund tiers
{
  const { load } = createLoader({
    overrides: { "./db": {}, "./holds": { getHoldStore() {}, HoldStoreUnavailableError: class extends Error {}, nightsOf: () => [] } },
  });
  const { refundFor } = load("src/lib/booking.ts");
  const start = Date.parse("2030-01-10T14:00:00+07:00");
  for (const [hours, full, below] of [[48, 1000, 500], [24, 500, 0]]) {
    const boundary = start - hours * 3600000;
    assert.equal(refundFor(1000, "2030-01-10", true, boundary - 60000), full);
    assert.equal(refundFor(1000, "2030-01-10", true, boundary), full);
    assert.equal(refundFor(1000, "2030-01-10", true, boundary + 60000), below);
  }
  const at = (text) => Date.parse(text);
  assert.equal(refundFor(1000, "2030-01-10", true, at("2030-01-08T06:00:00Z")), 1000, "49 hours ahead");
  assert.equal(refundFor(1000, "2030-01-10", true, at("2030-01-09T06:00:00Z")), 500, "25 hours ahead");
  assert.equal(refundFor(1000, "2030-01-10", true, at("2030-01-09T19:00:00Z")), 0, "12 hours ahead");
  assert.equal(refundFor(1000, "2030-01-10", false, at("2030-01-01T00:00:00Z")), 0, "non-refundable rate");
  console.log("PASS  refund policy tiers");
}

const loader = createLoader();
const { createMemoryHoldStore } = loader.load("src/lib/holds/memory.ts");
await scenarios("memory", createMemoryHoldStore());
if (process.env.REDIS_URL) {
  const { createRedisHoldStore } = loader.load("src/lib/holds/redis.ts");
  const store = createRedisHoldStore(process.env.REDIS_URL);
  try {
    await scenarios("redis", store);
  } finally {
    await store.close();
  }
} else {
  console.log("SKIP  booking scenarios on redis: REDIS_URL is not set");
}
