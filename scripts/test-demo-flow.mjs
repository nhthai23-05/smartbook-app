// Runs the SmartBook request handlers against disposable, synthetic PostgreSQL.
// The session and framework boundaries are test doubles; no .env, network, or
// actual Supabase instance is used. Run: node scripts/test-demo-flow.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { createLoader } from "./lib/load-ts.mjs";

function load(path, imports = {}) {
  const source = readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  assert.equal(diagnostics.length, 0, path);
  const exports = {};
  runInNewContext(outputText, {
    exports,
    console,
    process: { env: { DATABASE_URL: "memory-only", NODE_ENV: "test" } },
    require(name) {
      assert.ok(Object.hasOwn(imports, name), path + " unexpected import: " + name);
      return imports[name];
    },
  }, { filename: path });
  return exports;
}

const pg = new PGlite();
try {
  await pg.exec("create role anon nologin; create role authenticated nologin;");
  const migrationFolder = new URL("../supabase/migrations/", import.meta.url);
  for (const file of readdirSync(migrationFolder).filter((name) => /^\d+.*\.sql$/.test(name)).sort()) {
    await pg.exec(readFileSync(new URL(file, migrationFolder), "utf8"));
  }
  await pg.query(
    "insert into destinations (slug, name, region, lat, lng) values ($1, $2, $3, 16, 108)",
    ["fixture-city", "Fixture City", "Fixture Region"],
  );

  async function createUser(label, role) {
    const email = label + "@example.invalid";
    const result = await pg.query(
      "insert into users (email, full_name, role) values ($1, $2, $3) returning id",
      [email, "Fixture " + label, role],
    );
    return { id: result.rows[0].id, role, email };
  }
  const host = await createUser("host", "host");
  const admin = await createUser("admin", "admin");
  const guest = await createUser("guest", "customer");
  const other = await createUser("other", "customer");

  let session = host;
  let guestHash = null;
  // Holds live outside PostgreSQL. The in-process store follows the Redis rules and
  // takes a clock, so the test can let a hold run out without waiting ten minutes.
  let clock = Date.now();
  const holdTypes = createLoader().load("src/lib/holds/types.ts");
  const holdStore = createLoader().load("src/lib/holds/memory.ts").createMemoryHoldStore(() => clock);
  const holds = { ...holdTypes, getHoldStore: () => holdStore };
  const db = load("src/lib/db.ts", {
    "server-only": {},
    "./room-selection": load("src/lib/room-selection.ts"),
    "./booking-sql": load("src/lib/booking-sql.ts"),
    "./holds": holds,
    pg: { Pool: class { query(sql, args) { return pg.query(sql, args); } } },
  });
  const testDb = { ...db, withTransaction: (callback) => pg.transaction(callback) };
  const format = load("src/lib/format.ts");
  // Booking and payment code runs from source with the same database and hold store, and
  // a mock payment gateway that signs its notifications like the VNPay one does.
  const gatewayModule = createLoader().load("src/lib/payments/mock.ts");
  const gateway = gatewayModule.createMockGateway({ secret: "demo", pageUrl: "https://example.test/payment/mock" });
  const overrides = {
    "./db": testDb, "../db": testDb, "./holds": holds, "../holds": holds,
    "./index": { getGateway: () => gateway, mockSecret: () => "demo" },
  };
  const appLoader = createLoader({ overrides });
  const booking = appLoader.load("src/lib/booking.ts");
  const payments = appLoader.load("src/lib/payments/service.ts");
  const paymentTypes = appLoader.load("src/lib/payments/types.ts");
  const shared = {
    "next/server": { NextResponse: Response },
    "node:crypto": { randomUUID },
    "@/lib/db": testDb,
    "@/lib/auth-server": { getSessionUser: async () => session, getGuestCheckoutHash: async () => guestHash },
    "@/lib/request": { clientIp: () => "fixture", originAllowed: () => true },
    "@/lib/rate-limit": { rateLimit: () => ({ allowed: true }) },
  };
  const onboarding = load("src/app/api/host-properties/route.ts", {
    ...shared, "@/lib/slug": load("src/lib/slug.ts"),
  });
  const approval = load("src/app/api/admin/host-properties/[id]/route.ts", shared);
  const reserve = load("src/app/api/bookings/route.ts", {
    ...shared, "@/lib/format": format, "@/lib/booking": booking, "@/lib/guest-profile": { saveGuestProfile: async () => ({}) },
    "@/lib/transport": appLoader.load("src/lib/transport/index.ts"),
    "@/lib/transport/trips": appLoader.load("src/lib/transport/trips.ts"),
  });
  const cancellation = load("src/app/api/bookings/[id]/cancel/route.ts", {
    ...shared, "@/lib/format": format, "@/lib/booking": booking, "@/lib/payments/service": payments,
  });
  const payRoute = load("src/app/api/bookings/[id]/pay/route.ts", {
    ...shared, "@/lib/booking": booking, "@/lib/payments": paymentTypes, "@/lib/payments/service": payments,
  });
  // The guest opens the payment page; the gateway then reports the result by itself.
  async function startPayment(bookingId) {
    const { payment } = await expectStatus(payRoute.POST(send("POST", {}), parameter(bookingId)), 200);
    return payment;
  }
  function gatewayReports(payment, result = "success") {
    const params = Object.fromEntries(new URL(payment.paymentUrl).searchParams);
    const notification = gateway.verifyNotification({ ...params, result });
    assert.ok(notification, "the payment page link is signed");
    return payments.handlePaymentNotification(notification);
  }
  const send = (method, body) => new Request("https://example.invalid", {
    method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const parameter = (id) => ({ params: Promise.resolve({ id }) });
  async function expectStatus(responsePromise, status) {
    const response = await responsePromise;
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return payload;
  }

  const { property } = await expectStatus(onboarding.POST(send("POST", {
    name: "Fixture Courtyard", city: "fixture-city", address: "100 Fixture Lane",
    description: "Synthetic test listing", type: "hotel", images: ["/images/hero.jpg"],
    rooms: [{ name: "Fixture Double", price: 450000, inventory: 2, maxGuests: 2 }],
    pets: true,
  })), 201);
  assert.equal(property.status, "in_review");

  const listing = (await testDb.dbQuery(
    "select h.id, rt.id as room_id from hotels h join room_types rt on rt.hotel_id = h.id where h.slug = $1",
    [property.hotelSlug],
  ))[0];
  assert.ok(listing);
  const checkIn = format.addDaysISO(format.todayISO(), 30);
  const checkOut = format.addDaysISO(checkIn, 2);
  const search = () => db.getAvailableHotelPrices(checkIn, checkOut, 2, 3);
  assert.equal((await search()).has(listing.id), false, "draft hidden in search");

  session = admin;
  await expectStatus(approval.PATCH(send("PATCH", { action: "approve" }), parameter(property.id)), 200);
  const calendar = load("src/app/api/host-calendar/route.ts", { ...shared, "@/lib/format": format });
  session = host;
  await expectStatus(calendar.POST(send("POST", {
    roomTypeId: listing.room_id, date: checkIn, available: false,
  })), 200);
  assert.equal((await search()).has(listing.id), false, "host can close a night");
  await expectStatus(calendar.POST(send("POST", {
    roomTypeId: listing.room_id, date: checkIn, available: true,
  })), 200);
  session = guest;
  assert.equal((await search()).get(listing.id), 450000);
  assert.equal((await db.getHotelFull(property.hotelSlug)).policies.pets, "Được phép", "published pet policy");

  const { booking: receipt } = await expectStatus(reserve.POST(send("POST", {
    hotelId: listing.id, roomTypeId: listing.room_id, rooms: 2, guests: 3, checkIn, checkOut,
    guestName: "Fixture Guest", guestEmail: guest.email,
    idempotencyKey: "fixture-booking-key",
  })), 201);
  assert.equal(receipt.rooms, 2);
  assert.equal(receipt.nights, 2);
  assert.equal(receipt.roomTotal, 1800000);
  assert.equal(receipt.status, "pending_payment", "rooms are held until the guest confirms");
  assert.equal(receipt.items.length, 1);
  assert.equal((await search()).has(listing.id), false, "two held rooms exhaust inventory");
  const retry = await expectStatus(reserve.POST(send("POST", {
    hotelId: listing.id, roomTypeId: listing.room_id, rooms: 2, guests: 3, checkIn, checkOut,
    guestName: "Fixture Guest", guestEmail: guest.email,
    idempotencyKey: "fixture-booking-key",
  })), 200);
  assert.equal(retry.duplicate, true, "a repeated request returns the same booking");
  assert.equal(retry.booking.id, receipt.id);

  const { getBookingConfirmation } = load("src/lib/booking-confirmation.ts", {
    "server-only": {},
    "./auth-server": { ...shared["@/lib/auth-server"], requireUser: async () => { assert.ok(session); return session; } },
    "./booking-sql": load("src/lib/booking-sql.ts"),
    "./db": testDb,
    "./transport/trips": appLoader.load("src/lib/transport/trips.ts"),
    "./format": appLoader.load("src/lib/format.ts"),
    "./guarantee/queries": appLoader.load("src/lib/guarantee/queries.ts"),
  });
  assert.equal((await getBookingConfirmation(receipt.code))?.status, "pending_payment");
  session = other;
  await expectStatus(payRoute.POST(send("POST", {}), parameter(receipt.id)), 403);
  session = guest;
  const payment = await startPayment(receipt.id);
  assert.equal(payment.amount, receipt.total, "the amount locked when the rooms were held");
  assert.equal((await getBookingConfirmation(receipt.code))?.paymentStatus, "PENDING");
  assert.equal((await getBookingConfirmation(receipt.code))?.status, "pending_payment", "the browser decides nothing");
  assert.equal((await gatewayReports(payment)).outcome, "confirmed");
  assert.equal((await gatewayReports(payment)).status, "duplicate", "a repeated callback is harmless");
  await expectStatus(payRoute.POST(send("POST", {}), parameter(receipt.id)), 409);
  assert.equal((await search()).has(listing.id), false, "paid rooms stay booked after the hold is dropped");
  assert.equal((await holdStore.checkActive(receipt.id)).active, false);
  const reopened = await getBookingConfirmation(receipt.code);
  assert.equal(reopened?.code, receipt.code, "owner can reopen without browser storage");
  assert.equal(reopened?.status, "confirmed");
  assert.equal(reopened?.rooms, 2);
  session = other;
  assert.equal(await getBookingConfirmation(receipt.code), null, "another customer has no confirmation");

  session = guest;
  await expectStatus(cancellation.POST(send("POST", { reason: "fixture" }), parameter(receipt.id)), 200);
  const cancelled = await getBookingConfirmation(receipt.code);
  assert.equal(cancelled?.status, "cancelled");
  assert.equal(cancelled?.refundAmount, receipt.total, "100% back to the payment, more than 48 h ahead");
  assert.equal((await db.getRoomAvailability(listing.id, checkIn, checkOut))[listing.room_id], 2);
  assert.equal((await search()).get(listing.id), 450000, "cancellation releases both rooms");

  const holdRooms = async () => (await expectStatus(reserve.POST(send("POST", {
    hotelId: listing.id, roomTypeId: listing.room_id, rooms: 2, guests: 3, checkIn, checkOut,
    guestName: "Fixture Guest", guestEmail: guest.email,
  })), 201)).booking;

  // A hold that runs out frees the rooms; the sweep expires the booking (UC-08).
  const waiting = await holdRooms();
  assert.equal((await search()).has(listing.id), false);
  clock += 11 * 60 * 1000;
  assert.equal((await search()).get(listing.id), 450000, "an expired hold no longer blocks search");
  await pg.query("update bookings set expires_at = now() - interval '1 minute' where id = $1", [waiting.id]);
  assert.deepEqual({ ...(await booking.sweepExpiredBookings()) }, { checked: 1, expired: 1 });
  assert.equal((await getBookingConfirmation(waiting.code))?.status, "expired");
  assert.deepEqual({ ...(await booking.sweepExpiredBookings()) }, { checked: 0, expired: 0 });
  await expectStatus(payRoute.POST(send("POST", {}), parameter(waiting.id)), 409);
  await holdStore.release(waiting.id);
  clock = Date.now(); // payment sessions are timed by the real clock

  // The payment page was open when the hold ended. Paying late: the same rooms are taken
  // again when they are still free ...
  const lateBooking = await holdRooms();
  const latePayment = await startPayment(lateBooking.id);
  await holdStore.release(lateBooking.id); // the extended hold has run out
  await pg.query("update bookings set expires_at = now() - interval '1 minute' where id = $1", [lateBooking.id]);
  await booking.sweepExpiredBookings();
  assert.equal((await getBookingConfirmation(lateBooking.code))?.status, "expired");
  assert.equal((await gatewayReports(latePayment)).outcome, "reconfirmed");
  assert.equal((await getBookingConfirmation(lateBooking.code))?.status, "confirmed");
  assert.equal((await search()).has(listing.id), false);
  await expectStatus(cancellation.POST(send("POST", {}), parameter(lateBooking.id)), 200);

  // ... and the booking becomes UNFULFILLABLE, with a full refund, when someone else has them.
  const slow = await holdRooms();
  const slowPayment = await startPayment(slow.id);
  await holdStore.release(slow.id);
  await pg.query("update bookings set expires_at = now() - interval '1 minute' where id = $1", [slow.id]);
  await booking.sweepExpiredBookings();
  const winner = await holdRooms();
  assert.equal((await gatewayReports(await startPayment(winner.id))).outcome, "confirmed");
  const missed = await gatewayReports(slowPayment);
  assert.equal(missed.outcome, "unfulfillable");
  const lost = await getBookingConfirmation(slow.code);
  assert.equal(lost?.status, "unfulfillable");
  assert.equal(lost?.refundAmount, slow.total, "the late payment is refunded in full");
  assert.equal((await gatewayReports(slowPayment)).status, "duplicate");
  assert.equal((await getBookingConfirmation(slow.code))?.refundAmount, slow.total, "refunded once");
  // A guest can pay in the browser that created the hold, without claiming a matching account.
  session = null;
  const order = {
    asGuest: true, hotelId: listing.id, roomTypeId: listing.room_id, rooms: 1, guests: 1,
    checkIn: format.addDaysISO(checkIn, 10), checkOut: format.addDaysISO(checkOut, 10),
    guestName: "Anonymous Visitor", guestEmail: guest.email, idempotencyKey: "guest-order-1",
  };
  await expectStatus(reserve.POST(send("POST", order)), 401);
  guestHash = "a".repeat(64);
  const { booking: anonymous } = await expectStatus(reserve.POST(send("POST", order)), 201);
  const repeated = await expectStatus(reserve.POST(send("POST", order)), 200);
  assert.equal(repeated.booking.id, anonymous.id);
  assert.equal((await getBookingConfirmation(anonymous.code)).asGuest, true);
  assert.equal(await getBookingConfirmation(receipt.code), null);
  await expectStatus(cancellation.POST(send("POST", {}), parameter(anonymous.id)), 401);
  guestHash = "b".repeat(64);
  assert.equal(await getBookingConfirmation(anonymous.code), null);
  await expectStatus(payRoute.POST(send("POST", {}), parameter(anonymous.id)), 403);
  const secondBrowser = await expectStatus(reserve.POST(send("POST", order)), 201);
  assert.notEqual(secondBrowser.booking.id, anonymous.id);
  session = guest;
  guestHash = null;
  assert.equal(await getBookingConfirmation(anonymous.code), null);
  await expectStatus(payRoute.POST(send("POST", {}), parameter(anonymous.id)), 403);
  session = null;
  guestHash = "a".repeat(64);
  assert.equal((await gatewayReports(await startPayment(anonymous.id))).outcome, "confirmed");
  assert.equal((await getBookingConfirmation(anonymous.code)).status, "confirmed");
  await pg.query("update booking_events set created_at = now() - interval '25 hours' where booking_id = $1", [anonymous.id]);
  assert.equal(await getBookingConfirmation(anonymous.code), null);
  await expectStatus(payRoute.POST(send("POST", {}), parameter(anonymous.id)), 403);
  console.log("PASS guest checkout, retries, browser isolation, payment and expiry");
  console.log("PASS SmartBook synthetic demo flow: submit, approve, find, hold, pay, reopen, cancel and refund, expire, pay late");
} finally {
  await pg.close();
}
