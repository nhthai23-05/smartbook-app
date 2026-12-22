// Car transfers (report UC-05, UC-07, UC-11, NFR-02): fares and quotes, ride items in a
// booking, trip requests after payment, assignment without overlap, cancellation, the
// late-payment rule and the admin rules for partners. Disposable PostgreSQL (PGlite) with
// the real migrations; no network. Run:
//   node scripts/test-transfers.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { createLoader } from "./lib/load-ts.mjs";

const HOUR = 3_600_000;
// Values built inside the loader sandbox come from another realm; compare their JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));
const inHours = (hours) => new Date(Date.now() + hours * HOUR).toISOString();
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const migrations = new URL("../supabase/migrations/", import.meta.url);
const files = readdirSync(migrations).filter((name) => /^\d+.*\.sql$/.test(name)).sort();

const pg = new PGlite();
try {
  await pg.exec("create role anon nologin; create role authenticated nologin;");
  for (const file of files) await pg.exec(readFileSync(new URL(file, migrations), "utf8"));

  const secret = "test-secret";
  const base = createLoader();
  const { createMemoryHoldStore } = base.load("src/lib/holds/memory.ts");
  const store = createMemoryHoldStore();
  const { createMockGateway, mockToken } = base.load("src/lib/payments/mock.ts");
  const gateway = createMockGateway({ secret, pageUrl: "https://example.test/payment/mock" });
  const holdTypes = base.load("src/lib/holds/types.ts");
  const holds = { ...holdTypes, getHoldStore: () => store };
  const db = { dbQuery: async (sql, args) => (await pg.query(sql, args)).rows, withTransaction: (fn) => pg.transaction(fn) };
  const overrides = {
    "./db": db, "../db": db, "./holds": holds, "../holds": holds,
    "./index": { getGateway: () => gateway, mockSecret: () => secret },
  };
  const { load } = createLoader({ overrides });
  const booking = load("src/lib/booking.ts");
  const payments = load("src/lib/payments/service.ts");
  const transport = load("src/lib/transport/index.ts");
  const trips = load("src/lib/transport/trips.ts");
  const admin = load("src/lib/transport/admin.ts");

  const q = async (sql, args) => (await pg.query(sql, args)).rows;
  const one = async (sql, args) => (await q(sql, args))[0];

  // ---------------------------------------------------------------- fixtures
  await pg.exec("insert into destinations (slug, name, region, lat, lng) values ('dn', 'Đà Nẵng', 'R', 1, 1), ('hn', 'Hà Nội', 'R', 1, 1);");
  const [dnId, hnId] = (await q("select id from destinations order by slug")).map((row) => row.id).reverse();
  const user = async (name, role = "customer") => (await one(
    "insert into users (email, full_name, role) values ($1, $2, $3) returning id", [`${name}@example.invalid`, name, role])).id;
  const [guest, other, root] = [await user("guest"), await user("other"), await user("root", "admin")];
  const mkHotel = async (slug, destination) => (await one(
    `insert into hotels (slug, name, destination_id, type, stars, rating, address, lat, lng, description, price_from, original_price_from)
     values ($1, $1, $2, 'hotel', 3, 8, 'x', 1, 1, 'x', 100, 100) returning id`, [slug, destination])).id;
  const hotel = await mkHotel("dn-hotel", dnId);
  const hanoiHotel = await mkHotel("hn-hotel", hnId);
  const room = (await one(
    `insert into room_types (hotel_id, name, size_m2, bed, price, original_price, rooms_left, max_guests, tax_rate, refundable)
     values ($1, 'Room', 20, 'Double', 100000, 100000, 2, 2, 0.1, true) returning id`, [hotel])).id;

  // ---------------------------------------------------------------- UC-11 admin rules
  await assert.rejects(admin.createPartner(root, { name: "No contract", status: "ACTIVE" }), { code: "partner_incomplete" });
  const inactive = await admin.createPartner(root, { name: "Draft Cars", slaResponseMinutes: 20 });
  assert.equal(inactive.status, "INACTIVE", "a partner without licence and contract is not activated");
  await assert.rejects(admin.updatePartner(root, inactive.id, { status: "ACTIVE" }), { code: "partner_incomplete" });
  await assert.rejects(admin.createPartner(root, { name: "x" }), { code: "invalid_partner_name" });
  await assert.rejects(admin.createPartner(root, { name: "Bad SLA", slaResponseMinutes: 0 }), { code: "invalid_sla" });
  const partnerA = await admin.createPartner(root, { name: "Cars A", licenceNo: "LIC-A", contractNo: "CT-A", slaResponseMinutes: 30, status: "ACTIVE" });
  await assert.rejects(admin.createPartner(root, { name: "Copy", licenceNo: "LIC-A", contractNo: "CT-Z" }), { code: "duplicate_partner" });
  const partnerB = await admin.createPartner(root, { name: "Cars B", licenceNo: "LIC-B", contractNo: "CT-B", slaResponseMinutes: 15, status: "ACTIVE" });
  await admin.updatePartner(root, inactive.id, { licenceNo: "LIC-D", contractNo: "CT-D", status: "ACTIVE" });
  assert.equal((await one("select status from partners where id = $1", [inactive.id])).status, "ACTIVE", "activated once documents exist");
  console.log("PASS  partners need a licence and a contract to be activated");

  const fare = (partnerId, over = {}) => admin.createFare(root, {
    partnerId, destinationId: dnId, direction: "to_property", origin: "Sân bay", destination: "Khu vực Đà Nẵng",
    vehicleType: "Xe 4 chỗ", capacity: 3, luggageLimit: 3, price: 200000, ...over,
  });
  const sedanA = await fare(partnerA.id);
  const suvA = await fare(partnerA.id, { vehicleType: "Xe 7 chỗ", capacity: 6, luggageLimit: 5, price: 300000 });
  const backA = await fare(partnerA.id, { direction: "from_property", origin: "Khu vực Đà Nẵng", destination: "Sân bay", price: 210000 });
  await assert.rejects(fare(partnerA.id), { code: "duplicate_route" });
  await assert.rejects(fare(partnerA.id, { vehicleType: "Xe 9 chỗ", price: 10 }), { code: "invalid_price" });
  await assert.rejects(fare(partnerA.id, { destination: "Sân bay", origin: "Sân bay", vehicleType: "Xe 5" }), { code: "invalid_route" });
  const sedanB = await fare(partnerB.id, { price: 180000 });
  console.log("PASS  routes and fixed prices are validated and unique per partner");

  // ---------------------------------------------------------------- UC-05 quotes
  let options = await transport.transferOptions(hotel, 2, 2);
  const sedan = options.options.find((o) => o.direction === "to_property" && o.vehicleType === "Xe 4 chỗ");
  assert.equal(sedan.price, 180000, "the cheapest partner is offered for a route and vehicle type");
  assert.equal(sedan.routeFareId, sedanB.id);
  assert.deepEqual(Array.from(options.options.map((o) => o.vehicleType)).sort(), ["Xe 4 chỗ", "Xe 4 chỗ", "Xe 7 chỗ"].sort(), "two directions of the sedan, one 7-seat");
  options = await transport.transferOptions(hotel, 5, 2);
  assert.deepEqual([...new Set(options.options.map((o) => o.vehicleType))], ["Xe 7 chỗ"], "only the vehicle that fits");
  options = await transport.transferOptions(hotel, 9, 2);
  assert.equal(options.options.length, 0);
  assert.equal(options.noVehicleFits, true, "UC-05 2a: ask the customer to change the request");
  options = await transport.transferOptions(hanoiHotel, 2, 1);
  assert.deepEqual([options.noService, options.options.length], [true, 0]);
  await admin.updateFare(root, sedanB.id, { active: false });
  assert.equal((await transport.transferOptions(hotel, 2, 2)).options.find((o) => o.vehicleType === "Xe 4 chỗ" && o.direction === "to_property").price, 200000, "an inactive fare is not offered");
  await admin.updateFare(root, sedanB.id, { active: true });
  console.log("PASS  quotes show fitting vehicle types at the cheapest fixed price");

  // ---------------------------------------------------------------- booking helpers
  const guestDetails = { name: "G", email: "g@example.invalid", phone: null, requests: null, arrivalTime: null };
  const ride = (fareId, over = {}) => ({ routeFareId: fareId, pickupTime: inHours(72), passengers: 2, luggage: 1, landingTime: null, ...over });
  const book = (rides, { rooms = [], userId = guest } = {}) => booking.createHeldBooking({
    userId, hotelId: hotel, rooms, rides, checkIn: day(60), checkOut: day(62), guests: 2, guest: guestDetails, idempotencyKey: null,
  });
  const notify = (payment, result = "success") => {
    const notification = gateway.verifyNotification({
      ref: payment.txnRef, amount: String(payment.amount), token: mockToken(secret, payment.txnRef, payment.amount), result,
    });
    return payments.handlePaymentNotification(notification);
  };
  const pay = async (row, userId = guest) => notify(await payments.createPaymentSession({ bookingId: row.id, userId, ip: "1.2.3.4" }));
  const status = async (id) => (await one("select status from bookings where id = $1", [id])).status;

  // ---------------------------------------------------------------- validation of rides
  await assert.rejects(book([ride(sedanA.id, { pickupTime: inHours(1) })]), { code: "pickup_too_soon" });
  await assert.rejects(book([ride(sedanA.id, { pickupTime: "soon" })]), { code: "invalid_pickup_time" });
  await assert.rejects(book([ride(sedanA.id, { pickupAddress: "ab" })]), { code: "invalid_pickup_address" });
  await assert.rejects(book([ride(sedanA.id, { pickupAddress: "x".repeat(201) })]), { code: "invalid_pickup_address" });
  await assert.rejects(book([ride(sedanA.id, { passengers: 4 })]), { code: "no_vehicle_fits" });
  await assert.rejects(book([ride(sedanA.id, { luggage: 4 })]), { code: "no_vehicle_fits" });
  await assert.rejects(book([ride(randomUUID())]), { code: "route_not_found" });
  await assert.rejects(book([]), { code: "invalid_occupancy" });
  await admin.updatePartner(root, inactive.id, { status: "INACTIVE" });
  const draftFare = await fare(inactive.id, { vehicleType: "Xe 5 chỗ" });
  await assert.rejects(book([ride(draftFare.id)]), { code: "route_not_found" }, "an inactive partner cannot be booked");
  const foreign = await admin.createFare(root, {
    partnerId: partnerA.id, destinationId: hnId, direction: "to_property", origin: "Nội Bài", destination: "Khu vực Hà Nội",
    vehicleType: "Xe 4 chỗ", capacity: 3, luggageLimit: 3, price: 250000,
  });
  await assert.rejects(book([ride(foreign.id)]), { code: "route_not_found" }, "a fare of another area is refused");
  assert.equal((await one("select count(*)::int as n from bookings")).n, 0, "a refused request saves nothing");
  console.log("PASS  ride requests are validated before anything is saved");

  // ---------------------------------------------------------------- transfer only
  const solo = (await book([ride(sedanA.id, { passengers: 3, luggage: 3, landingTime: inHours(71), pickupAddress: "  12 Nguyễn Huệ,   Phan Thiết " })])).row;
  assert.equal(solo.total, 200000, "price locked from the fare");
  const soloDb = await one("select nights, rooms, ride_total, room_total, status, locked_price from bookings where id = $1", [solo.id]);
  assert.deepEqual({ ...soloDb }, { nights: 0, rooms: 0, ride_total: 200000, room_total: 0, status: "pending_payment", locked_price: 200000 });
  assert.equal((await store.checkActive(solo.id)).active, false, "a transfer-only booking holds no room");
  const soloItem = await one("select item_type, unit_price, line_total, status, passengers, luggage, landing_time, pickup_address from booking_items where booking_id = $1", [solo.id]);
  assert.deepEqual([soloItem.item_type, soloItem.line_total, soloItem.status, soloItem.passengers, soloItem.luggage], ["RIDE", 200000, "PENDING", 3, 3]);
  assert.ok(soloItem.landing_time);
  assert.equal(soloItem.pickup_address, "12 Nguyễn Huệ, Phan Thiết", "the guest address is stored, trimmed");
  assert.equal((await one("select count(*)::int as n from trips")).n, 0, "no trip request before payment");
  const done = await pay(solo);
  assert.equal(done.status, "processed");
  assert.equal(done.outcome, "confirmed");
  assert.equal(await status(solo.id), "confirmed");
  const trip = await one("select * from trips where item_id = (select id from booking_items where booking_id = $1)", [solo.id]);
  assert.equal(trip.status, "REQUESTED");
  assert.equal(trip.partner_id, partnerA.id);
  assert.ok(Math.abs(new Date(trip.response_deadline).getTime() - Date.now() - 30 * 60_000) < 10_000, "deadline = now + partner SLA");
  assert.equal((await one("select count(*)::int as n from trips")).n, 1);
  assert.equal((await pay(solo).catch((e) => e.code)), "not_payable", "no second payment for a paid booking");
  const again = await notify(await one("select txn_ref as \"txnRef\", amount from payments where booking_id = $1", [solo.id]));
  assert.equal(again.status, "duplicate");
  assert.equal((await one("select count(*)::int as n from trips")).n, 1, "a repeated callback creates no second trip");
  console.log("PASS  a transfer-only booking is paid and becomes a trip request for the partner");

  // partner notification
  const driverUser = await user("partner-a", "partner");
  await q("update users set partner_id = $2 where id = $1", [driverUser, partnerA.id]);
  const attach = await admin.attachPartnerAccount(root, partnerB.id, "other@example.invalid");
  assert.equal((await one("select role, partner_id from users where id = $1", [other])).role, "partner");
  assert.equal(attach.userId, other);
  await assert.rejects(admin.attachPartnerAccount(root, partnerB.id, "root@example.invalid"), { code: "cannot_change_admin" });
  await assert.rejects(admin.attachPartnerAccount(root, partnerB.id, "nobody@example.invalid"), { code: "user_not_found" });

  // ---------------------------------------------------------------- fleet
  const carA = (await admin.addVehicle(partnerA.id, { plateNumber: "43a-111.11", vehicleType: "Xe 4 chỗ", capacity: 4 })).id;
  const carA2 = (await admin.addVehicle(partnerA.id, { plateNumber: "43A-111.12", vehicleType: "Xe 4 chỗ", capacity: 4 })).id;
  const vanA = (await admin.addVehicle(partnerA.id, { plateNumber: "43B-222.22", vehicleType: "Xe 16 chỗ", capacity: 16 })).id;
  const carB = (await admin.addVehicle(partnerB.id, { plateNumber: "43C-333.33", vehicleType: "Xe 4 chỗ", capacity: 4 })).id;
  await assert.rejects(admin.addVehicle(partnerA.id, { plateNumber: "43A-111.11", vehicleType: "x", capacity: 4 }), { code: "duplicate_plate" });
  await assert.rejects(admin.addVehicle(partnerA.id, { plateNumber: "", vehicleType: "x", capacity: 4 }), { code: "invalid_vehicle" });
  const d1 = (await admin.addDriver(partnerA.id, { name: "An", phone: "0901000001" })).id;
  const d2 = (await admin.addDriver(partnerA.id, { name: "Binh", phone: "0901000002" })).id;
  const dB = (await admin.addDriver(partnerB.id, { name: "Cuong", phone: "0902000001" })).id;
  await assert.rejects(admin.addDriver(partnerA.id, { name: "", phone: "1" }), { code: "invalid_driver" });
  assert.equal((await admin.loadFleet(partnerA.id)).vehicles.length, 3);
  assert.equal((await admin.loadFleet(partnerB.id)).drivers.length, 1, "each partner sees only its own fleet");
  console.log("PASS  a partner manages its own vehicles and drivers");

  // ---------------------------------------------------------------- UC-07 assignment
  const who = { partnerId: partnerA.id, actorId: driverUser };
  const tripOf = async (bookingRow) => (await one("select id, status from trips where item_id = (select id from booking_items where booking_id = $1 and item_type = 'RIDE' limit 1)", [bookingRow.id]));
  const solos = await tripOf(solo);
  await assert.rejects(trips.assignTrip({ tripId: solos.id, partnerId: partnerB.id, actorId: other, vehicleId: carB, driverId: dB }), { code: "trip_not_found" }, "another partner cannot touch the trip");
  await assert.rejects(trips.assignTrip({ tripId: solos.id, ...who, vehicleId: carB, driverId: d1 }), { code: "vehicle_not_found" }, "only its own vehicle");
  await assert.rejects(trips.assignTrip({ tripId: solos.id, ...who, vehicleId: carA, driverId: dB }), { code: "driver_not_found" }, "only its own driver");
  await assert.rejects(trips.assignTrip({ tripId: randomUUID(), ...who, vehicleId: carA, driverId: d1 }), { code: "trip_not_found" });
  const assigned = await trips.assignTrip({ tripId: solos.id, ...who, vehicleId: carA, driverId: d1 });
  assert.equal(assigned.status, "ASSIGNED");
  const sent = await one("select recipient, payload from notification_outbox where booking_id = $1 and template = 'driver_details'", [solo.id]);
  assert.equal(sent.payload.driverName, "An");
  assert.equal(sent.payload.driverPhone, "0901000001");
  assert.equal(sent.payload.plateNumber, "43A-111.11", "the guest receives name, phone and plate");
  assert.equal(sent.recipient, "g@example.invalid");
  const seen = await trips.loadBookedRides(solo.id);
  assert.deepEqual([seen[0].tripStatus, seen[0].driverName, seen[0].plateNumber, seen[0].price], ["ASSIGNED", "An", "43A-111.11", 200000]);

  // a second paid ride at the same time, then the overlap rules
  const pickup = (await one("select pickup_time from booking_items where booking_id = $1", [solo.id])).pickup_time;
  const mkPaid = async (offsetMinutes, over = {}) => {
    const created = (await book([ride(sedanA.id, { pickupTime: new Date(new Date(pickup).getTime() + offsetMinutes * 60_000).toISOString(), ...over })])).row;
    await pay(created);
    return { row: created, trip: await tripOf(created) };
  };
  const clash = await mkPaid(30);
  const requested = await one("select recipient from notification_outbox where booking_id = $1 and template = 'trip_requested'", [clash.row.id]);
  assert.equal(requested.recipient, "partner-a@example.invalid", "the partner's user is told about the request");
  await assert.rejects(trips.assignTrip({ tripId: clash.trip.id, ...who, vehicleId: carA, driverId: d2 }), { code: "vehicle_busy" }, "no vehicle on two overlapping trips");
  await assert.rejects(trips.assignTrip({ tripId: clash.trip.id, ...who, vehicleId: carA2, driverId: d1 }), { code: "driver_busy" }, "no driver on two overlapping trips");
  assert.equal((await one("select status, vehicle_id from trips where id = $1", [clash.trip.id])).status, "REQUESTED", "a rejected assignment changes nothing");
  assert.equal((await q("select 1 from booking_events where booking_id = $1 and event_type = 'trip_assigned'", [clash.row.id])).length, 0);
  await trips.assignTrip({ tripId: clash.trip.id, ...who, vehicleId: carA2, driverId: d2 });
  const later = await mkPaid(150);
  await trips.assignTrip({ tripId: later.trip.id, ...who, vehicleId: carA, driverId: d1 }); // 150 min after: no overlap
  const edge = await mkPaid(-120);
  await trips.assignTrip({ tripId: edge.trip.id, ...who, vehicleId: carA, driverId: d1 }); // ends exactly when the first starts
  console.log("PASS  a partner assigns its own vehicle and driver; overlapping trips are refused");

  // reassignment keeps the same trip and frees the old vehicle
  await trips.assignTrip({ tripId: solos.id, ...who, vehicleId: vanA, driverId: d1 });
  await trips.assignTrip({ tripId: clash.trip.id, ...who, vehicleId: carA, driverId: d2 });
  assert.equal((await one("select vehicle_id from trips where id = $1", [clash.trip.id])).vehicle_id, carA, "a freed vehicle can take another trip");
  await assert.rejects(trips.assignTrip({ tripId: solos.id, ...who, vehicleId: carA, driverId: d2 }), { code: "vehicle_busy" });

  // two assignments of one vehicle at once: exactly one wins
  const raceA = await mkPaid(3000);
  const raceB = await mkPaid(3030);
  const race = await Promise.allSettled([
    trips.assignTrip({ tripId: raceA.trip.id, ...who, vehicleId: carA2, driverId: d1 }),
    trips.assignTrip({ tripId: raceB.trip.id, ...who, vehicleId: carA2, driverId: d2 }),
  ]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1, "exactly one concurrent assignment succeeds");
  assert.equal(race.find((r) => r.status === "rejected").reason.code, "vehicle_busy");
  console.log("PASS  concurrent assignments never double-book a vehicle");

  // vehicle capacity
  const bigGroup = (await book([ride(suvA.id, { passengers: 6, luggage: 2, pickupTime: inHours(200) })])).row;
  await pay(bigGroup);
  await assert.rejects(trips.assignTrip({ tripId: (await tripOf(bigGroup)).id, ...who, vehicleId: carA, driverId: d1 }), { code: "vehicle_too_small" });
  await trips.assignTrip({ tripId: (await tripOf(bigGroup)).id, ...who, vehicleId: vanA, driverId: d1 });

  // ---------------------------------------------------------------- decline and silence
  const declined = await mkPaid(5000);
  const declineResult = await trips.declineTrip({ tripId: declined.trip.id, ...who, reason: "no car" });
  assert.equal(declineResult.status, "DECLINED");
  assert.equal((await one("select status, decline_reason from trips where id = $1", [declined.trip.id])).decline_reason, "no car");
  await assert.rejects(trips.assignTrip({ tripId: declined.trip.id, ...who, vehicleId: carA, driverId: d1 }), { code: "trip_not_assignable" });
  const silent = await mkPaid(6000);
  await q("update trips set response_deadline = now() - interval '1 minute' where id = $1", [silent.trip.id]);
  const swept = await trips.sweepTripDeadlines();
  assert.deepEqual(plain(swept), [silent.trip.id], "only the unanswered request lapses");
  assert.equal((await one("select status from trips where id = $1", [silent.trip.id])).status, "NO_RESPONSE");
  assert.deepEqual(plain(await trips.sweepTripDeadlines()), [], "once");
  console.log("PASS  a declined trip and an unanswered request are recorded for the guarantee flow");

  // ---------------------------------------------------------------- arrival and completion
  await assert.rejects(trips.markArrived({ tripId: solos.id, ...who }), { code: "too_early" });
  await assert.rejects(trips.completeTrip({ tripId: solos.id, ...who }), { code: "too_early" });
  await q("update trips set pickup_time = now() + interval '20 minutes' where id = $1", [solos.id]);
  await assert.rejects(trips.completeTrip({ tripId: declined.trip.id, ...who }), { code: "trip_not_assigned" });
  await trips.markArrived({ tripId: solos.id, ...who });
  assert.ok((await one("select arrived_at from trips where id = $1", [solos.id])).arrived_at);
  await trips.completeTrip({ tripId: solos.id, ...who });
  assert.equal((await one("select status from trips where id = $1", [solos.id])).status, "COMPLETED");
  assert.equal((await one("select status from booking_items where booking_id = $1", [solo.id])).status, "COMPLETED");
  await assert.rejects(booking.cancelBookingItems({ bookingId: solo.id, user: { id: guest, role: "customer" }, reason: null }), { code: "not_cancellable" }, "a completed ride is not cancelled");
  console.log("PASS  the partner completes a ride after the pickup");

  // ---------------------------------------------------------------- room + ride in one booking
  const mixed = (await book([ride(sedanA.id, { pickupTime: inHours(100) })], { rooms: [{ roomTypeId: room, quantity: 1 }] })).row;
  assert.equal(mixed.total, 220000 + 200000, "one room (2 nights, 10% tax) and one ride");
  assert.equal((await store.checkActive(mixed.id)).active, true, "the room is held");
  const mixedDb = await one("select nights, rooms, room_total, ride_total, check_in::text as check_in from bookings where id = $1", [mixed.id]);
  assert.deepEqual([mixedDb.nights, mixedDb.rooms, mixedDb.room_total, mixedDb.ride_total, mixedDb.check_in], [2, 1, 200000, 200000, day(60)]);
  const mixedPaid = await pay(mixed);
  assert.equal(mixedPaid.outcome, "confirmed");
  assert.deepEqual((await q("select item_type, status from booking_items where booking_id = $1 order by item_type", [mixed.id])).map((r) => `${r.item_type}:${r.status}`), ["RIDE:CONFIRMED", "ROOM:CONFIRMED"]);
  assert.equal((await q("select 1 from trips where item_id in (select id from booking_items where booking_id = $1)", [mixed.id])).length, 1);

  // cancel only the ride: the room stays, the ride is refunded by its own pickup time
  const rideItem = (await one("select id from booking_items where booking_id = $1 and item_type = 'RIDE'", [mixed.id])).id;
  const cancelled = await booking.cancelBookingItems({ bookingId: mixed.id, user: { id: guest, role: "customer" }, reason: "no ride", itemIds: [rideItem] });
  assert.equal(cancelled.status, "partially_cancelled");
  assert.equal(cancelled.refund_total, 200000, "pickup more than 48 h away: full refund");
  assert.equal((await one("select status from trips where item_id = $1", [rideItem])).status, "CANCELLED", "the trip is cancelled");
  assert.equal((await one("select count(*)::int as n from notification_outbox where booking_id = $1 and template = 'trip_cancelled'", [mixed.id])).n, 1, "the partner is told about the cancelled ride");
  const refund = await one("select kind, amount, status from refunds where booking_id = $1", [mixed.id]);
  assert.deepEqual([refund.kind, refund.amount], ["cancellation", 200000]);
  assert.equal((await one("select status from booking_items where booking_id = $1 and item_type = 'ROOM'", [mixed.id])).status, "CONFIRMED");
  console.log("PASS  a room and a ride in one booking; the ride is cancelled and refunded alone");

  // refund tiers count from the pickup time
  const pickupAt = async (hours) => {
    const created = (await book([ride(suvA.id)])).row;
    await pay(created);
    await q("update booking_items set pickup_time = now() + ($2 || ' hours')::interval where booking_id = $1", [created.id, String(hours)]);
    return created;
  };
  const cancelFull = await booking.cancelBookingItems({ bookingId: (await pickupAt(60)).id, user: { id: guest, role: "customer" }, reason: null });
  const cancelHalf = await booking.cancelBookingItems({ bookingId: (await pickupAt(30)).id, user: { id: guest, role: "customer" }, reason: null });
  const cancelNone = await booking.cancelBookingItems({ bookingId: (await pickupAt(10)).id, user: { id: guest, role: "customer" }, reason: null });
  assert.deepEqual([cancelFull.refund_total, cancelHalf.refund_total, cancelNone.refund_total], [300000, 150000, 0], "100%, 50% and 0% from the pickup time");
  const started = await pickupAt(-1);
  await assert.rejects(booking.cancelBookingItems({ bookingId: started.id, user: { id: guest, role: "customer" }, reason: null }), { code: "cannot_cancel_after_checkin" }, "a ride that has started is not cancelled");
  await assert.rejects(booking.cancelBookingItems({ bookingId: (await pickupAt(60)).id, user: { id: other, role: "customer" }, reason: null }), { code: "forbidden" });
  console.log("PASS  ride refunds follow the 48 h / 24 h rule from the pickup time");

  // UC-04 step 3: the preview shows what the cancellation then pays, and changes nothing.
  const previewed = await pickupAt(30);
  const preview = await booking.previewCancellation({ bookingId: previewed.id, user: { id: guest, role: "customer" }, reason: null });
  assert.deepEqual([preview.pendingPayment, preview.refundTotal, preview.items.length], [false, 150000, 1]);
  assert.equal(preview.items[0].refund, 150000);
  assert.equal((await one("select status from bookings where id = $1", [previewed.id])).status, "confirmed", "a preview cancels nothing");
  assert.equal((await one("select status from booking_items where booking_id = $1", [previewed.id])).status, "CONFIRMED");
  assert.equal((await one("select count(*)::int as n from refunds where booking_id = $1", [previewed.id])).n, 0, "a preview records no refund");
  await assert.rejects(booking.previewCancellation({ bookingId: previewed.id, user: { id: other, role: "customer" }, reason: null }), { code: "forbidden" });
  const real = await booking.cancelBookingItems({ bookingId: previewed.id, user: { id: guest, role: "customer" }, reason: null });
  assert.equal(real.refund_total, preview.refundTotal, "the cancellation pays exactly what the preview showed");
  const unpaidPreview = (await book([ride(sedanA.id)])).row;
  const unpaidShown = await booking.previewCancellation({ bookingId: unpaidPreview.id, user: { id: guest, role: "customer" }, reason: null });
  assert.deepEqual([unpaidShown.pendingPayment, unpaidShown.refundTotal], [true, 0]);
  assert.equal((await one("select status from bookings where id = $1", [unpaidPreview.id])).status, "pending_payment", "previewing an unpaid booking keeps it held");
  console.log("PASS  UC-04: the refund is shown before confirming and matches the real cancellation");

  // a booking that was never paid just releases
  const unpaid = (await book([ride(sedanA.id)])).row;
  const released = await booking.cancelBookingItems({ bookingId: unpaid.id, user: { id: guest, role: "customer" }, reason: null });
  assert.deepEqual([released.status, released.refund_total], ["cancelled", 0]);
  assert.equal((await q("select 1 from trips where item_id in (select id from booking_items where booking_id = $1)", [unpaid.id])).length, 0);

  // ---------------------------------------------------------------- expiry and late payment
  const lateOk = (await book([ride(sedanA.id, { pickupTime: inHours(90) })])).row;
  const lateSession = await payments.createPaymentSession({ bookingId: lateOk.id, userId: guest, ip: "1.2.3.4" });
  await q("update bookings set expires_at = now() - interval '1 minute' where id = $1", [lateOk.id]);
  assert.equal((await booking.sweepExpiredBookings()).expired >= 1, true);
  assert.equal(await status(lateOk.id), "expired", "a transfer-only booking expires at its own deadline");
  const liveTransfer = (await book([ride(sedanA.id)])).row;
  assert.equal((await booking.sweepExpiredBookings()).expired, 0, "a booking still within its time is not expired");
  assert.equal(await status(liveTransfer.id), "pending_payment");
  const lateDone = await notify(lateSession);
  assert.equal(lateDone.outcome, "reconfirmed", "late payment confirms while the pickup is far enough away");
  assert.equal((await q("select 1 from trips where item_id in (select id from booking_items where booking_id = $1)", [lateOk.id])).length, 1);

  const lateBad = (await book([ride(sedanA.id, { pickupTime: inHours(90) })])).row;
  const badSession = await payments.createPaymentSession({ bookingId: lateBad.id, userId: guest, ip: "1.2.3.4" });
  await q("update bookings set expires_at = now() - interval '1 minute' where id = $1", [lateBad.id]);
  await booking.sweepExpiredBookings();
  await q("update booking_items set pickup_time = now() + interval '30 minutes' where booking_id = $1", [lateBad.id]);
  const badDone = await notify(badSession);
  assert.equal(badDone.outcome, "unfulfillable", "pickup within the hour cannot be dispatched any more");
  assert.equal(await status(lateBad.id), "unfulfillable");
  const fullRefund = await one("select kind, amount from refunds where booking_id = $1", [lateBad.id]);
  assert.deepEqual([fullRefund.kind, fullRefund.amount], ["unfulfillable", 200000], "the guest is refunded in full");
  assert.equal((await q("select 1 from trips where item_id in (select id from booking_items where booking_id = $1)", [lateBad.id])).length, 0);
  console.log("PASS  late payment: reconfirmed while dispatchable, otherwise unfulfillable with a full refund");

  // ---------------------------------------------------------------- termination
  await admin.updatePartner(root, partnerB.id, { status: "TERMINATED" });
  await assert.rejects(admin.updatePartner(root, partnerB.id, { status: "ACTIVE" }), { code: "partner_terminated" });
  assert.equal((await transport.transferOptions(hotel, 2, 2)).options.find((o) => o.vehicleType === "Xe 4 chỗ" && o.direction === "to_property").price, 200000, "a terminated partner receives no new trips");
  await assert.rejects(book([ride(sedanB.id)]), { code: "route_not_found" });
  const lockedPrice = (await book([ride(sedanA.id)])).row;
  await admin.updateFare(root, sedanA.id, { price: 999000 });
  assert.equal((await one("select line_total from booking_items where booking_id = $1", [lockedPrice.id])).line_total, 200000, "a new price does not change a booking that exists");
  assert.equal((await book([ride(sedanA.id)])).row.total, 999000);
  assert.equal((await q("select 1 from admin_audit_log where action = 'partner_updated'")).length > 0, true, "admin changes are audited");
  console.log("PASS  a terminated partner gets no new trips; price changes apply to new bookings only");

  await assert.rejects(admin.removeFleetItem(partnerA.id, "vehicle", carA), { code: "in_use" }, "a vehicle with trips stays on record");
  const spare = (await admin.addVehicle(partnerA.id, { plateNumber: "43D-444.44", vehicleType: "Xe 4 chỗ", capacity: 4 })).id;
  await admin.removeFleetItem(partnerA.id, "vehicle", spare);
  await assert.rejects(admin.removeFleetItem(partnerB.id, "vehicle", carA), { code: "not_found" });
  void backA;
  console.log("\nTransfers suite passed.");
} finally {
  await pg.close();
}
