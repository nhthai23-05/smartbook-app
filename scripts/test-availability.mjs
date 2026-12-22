// node scripts/test-availability.mjs — isolated, synthetic PostgreSQL fixtures only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { createLoader } from "./lib/load-ts.mjs";

// Exercise the application functions, not a copy of the SQL. Restrict imports to
// explicit test doubles; neither pg, Next nor any local environment file is loaded.
function load(name, imports = {}) {
  const source = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    process: { env: { DATABASE_URL: "memory-only", NODE_ENV: "test" } },
    require(id) {
      assert.ok(Object.hasOwn(imports, id), `Unexpected import: ${id}`);
      return imports[id];
    },
  }, { filename: `${name}.ts` });
  return exports;
}

const pg = new PGlite();
try {
  const format = load("format");
  // Holds are kept outside the database; the in-process store follows the same rules.
  const { createMemoryHoldStore } = createLoader().load("src/lib/holds/memory.ts");
  const holdStore = createMemoryHoldStore();
  const { getAvailableHotelPrices, getRoomAvailability, getHotelFull, getHotelSummaries } = load("db", {
    "server-only": {},
    "./room-selection": load("room-selection"),
    "./booking-sql": load("booking-sql"),
    "./holds": { getHoldStore: () => holdStore },
    pg: { Pool: class { query(sql, args) { return pg.query(sql, args); } } },
  });

  await pg.exec(`
    create table hotels(id text primary key, status text);
    create table room_types(id text primary key, hotel_id text, price int, rooms_left smallint,
                            max_guests smallint, tax_rate numeric, refundable boolean);
    create table calendar_days(room_type_id text, date date, available boolean, inventory smallint,
                               unique (room_type_id, date));
    create table booking_items(room_type_id text, item_type text, status text, check_in date,
                               check_out date, quantity smallint);
    insert into hotels values
      ('main','live'), ('closed','live'), ('dual','live'), ('paused','paused'), ('draft','draft');
    insert into room_types values
      ('r','main',100,2,2,.13,true), ('c','closed',50,2,2,.13,true),
      ('cheap','dual',50,2,2,.13,true), ('larger','dual',100,2,3,.13,true),
      ('p','paused',5,2,2,.13,true), ('d','draft',5,2,2,.13,true);
    insert into calendar_days values
      ('c','2027-01-02',false,2), ('cheap','2027-01-02',false,0), ('r','2027-01-04',false,0);
    insert into booking_items values
      ('r','ROOM','CONFIRMED','2027-01-02','2027-01-03',1),
      ('r','ROOM','CANCELLED','2027-01-01','2027-01-02',2),
      ('r','ROOM','PENDING','2027-01-01','2027-01-04',2);
  `);

  const start = "2027-01-01";
  const end = "2027-01-04";
  const prices = await getAvailableHotelPrices(start, end, 1, 2);
  assert.equal(prices.has("closed"), false, "a closed middle night blocks the stay");
  assert.equal(prices.get("dual"), 100, "only eligible rooms set the minimum price");
  assert.equal(prices.get("main"), 100, "checkout day and cancelled reservations are excluded");
  assert.equal(prices.has("paused"), false);
  assert.equal(prices.has("draft"), false);
  assert.equal((await getAvailableHotelPrices(start, end, 2, 3)).has("main"), false);
  assert.equal((await getAvailableHotelPrices(start, start, 1, 2)).size, 0);
  assert.equal((await getAvailableHotelPrices(start, end, 3, 7)).has("dual"), false, "closed middle night prevents a mix");
  assert.equal((await getAvailableHotelPrices(start, "2027-01-02", 3, 7)).get("dual"), 50);
  assert.equal((await getAvailableHotelPrices(start, "2027-01-02", 3, 9)).has("dual"), false);
  const group = await getAvailableHotelPrices(start, end, 1, 3);
  assert.equal(group.has("main"), false, "room capacity matters");
  assert.equal(group.get("dual"), 100);
  assert.equal((await getRoomAvailability("closed", start, end)).c, 0, "closure overrides stale inventory");
  assert.equal((await getRoomAvailability("main", start, end)).r, 1);

  // Rooms another guest is holding while they pay are not available, and a release or
  // an expiry gives them back. Pending items are protected by the hold, not counted twice.
  const hold = (bookingId, quantity, checkIn, checkOut) => holdStore.holdAll({
    bookingId,
    ttlSeconds: 60,
    lines: [{
      holdId: `${bookingId}-line`, roomTypeId: "r", quantity, checkIn, checkOut,
      capacity: { "2027-01-01": 2, "2027-01-02": 1, "2027-01-03": 2 },
    }],
  });
  assert.equal((await hold("guest-1", 1, "2027-01-02", "2027-01-03")).ok, true);
  assert.equal((await getRoomAvailability("main", start, end)).r, 0, "a held night counts against stock");
  assert.equal((await getAvailableHotelPrices(start, end, 1, 2)).has("main"), false);
  assert.equal((await hold("guest-2", 1, "2027-01-02", "2027-01-03")).ok, false, "nothing left to hold");
  await holdStore.release("guest-1");
  assert.equal((await getRoomAvailability("main", start, end)).r, 1, "release returns the room");
  assert.equal((await getAvailableHotelPrices(start, end, 1, 2)).get("main"), 100);

  const sample = { slug: "gone", name: "Demo", destination: { name: "Đà Nẵng", slug: "da-nang" } };
  const catalog = load("data", {
    "@/data/hotels.json": { default: [sample] },
    "./db": {
      hasDatabase: () => true,
      getHotelFull: async () => null,
      getHotelSummaries: async () => [],
    },
  });
  assert.equal((await catalog.loadHotels()).length, 0, "empty database result is authoritative");
  assert.equal(await catalog.loadHotelBySlug("gone"), undefined, "do not restore an unpublished listing");
  const { defaultSearchQuery, filterHotels } = load("search", { "./format": format });
  assert.equal(filterHotels([sample], { ...defaultSearchQuery(), destination: "Da Nang" }).length, 1);
  console.log("PASS  availability, capacity, listing status and destination matching");

  // Exercise the real host toggle against the same SQL that search, detail and
  // checkout use. Freeze the date; do not import application auth or a DB client.
  const roomTypeId = "00000000-0000-4000-8000-000000000001";
  await pg.exec(`
    create table host_properties(id text primary key, host_id text, hotel_id text, status text,
                                 policies jsonb, updated_at timestamptz);
    create table host_rooms(host_property_id text, room_type_id text);
    insert into hotels values ('host','live');
    insert into room_types values ('${roomTypeId}','host',90,3,2,.13,true);
    insert into host_properties values ('hp','owner','host','live','{}',now());
    insert into host_rooms values ('hp','${roomTypeId}');
    alter table calendar_days add column price int, add column min_nights smallint default 1;
  `);
  const { POST } = load("../app/api/host-calendar/route", {
    "next/server": { NextResponse: Response },
    "@/lib/db": { withTransaction: (fn) => pg.transaction(fn) },
    "@/lib/auth-server": { getSessionUser: async () => ({ id: "owner", role: "host" }) },
    "@/lib/format": { ...format, todayISO: () => start },
    "@/lib/request": { originAllowed: () => true },
    "@/lib/rate-limit": { rateLimit: () => ({ allowed: true }) },
  });
  async function changeDay(action, status = 200) {
    const response = await POST(new Request("http://localhost/api/host-calendar", {
      method: "POST",
      body: JSON.stringify({ roomTypeId, date: start, ...action }),
    }));
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result.calendar;
  }
  const nextDay = format.addDaysISO(start, 1);
  const remaining = async () => (await getRoomAvailability("host", start, nextDay))[roomTypeId];
  assert.equal((await changeDay({ available: false })).inventory, 0);
  assert.equal(await remaining(), 0);
  const opened = await changeDay({ available: true });
  assert.equal(opened.inventoryOverride, null);
  assert.equal(opened.inventory, 3);
  await pg.query("update room_types set rooms_left = 1 where id = $1", [roomTypeId]);
  assert.equal(await remaining(), 1, "reopened day inherits a reduced base inventory");
  assert.equal((await getAvailableHotelPrices(start, nextDay, 2, 2)).has("host"), false);
  await pg.query("update room_types set rooms_left = 3 where id = $1", [roomTypeId]);
  assert.equal(await remaining(), 3, "an increase is inherited too");
  await pg.query(
    "update calendar_days set inventory = 1, price = 120, min_nights = 2 where room_type_id = $1",
    [roomTypeId],
  );
  assert.equal((await changeDay({ available: false })).inventoryOverride, 1);
  assert.equal(await remaining(), 0, "closing overrides, but does not erase, a custom limit");
  assert.equal((await changeDay({ available: true })).inventory, 1);
  assert.equal(await remaining(), 1);
  await pg.query("update calendar_days set inventory = 0 where room_type_id = $1", [roomTypeId]);
  await changeDay({ available: false });
  await changeDay({ available: true, resetInventory: true }, 400);
  assert.equal((await changeDay({ available: true })).inventory, 0, "never infer the intent of a stored zero");
  await changeDay({ available: false });
  const reset = await changeDay({ resetInventory: true });
  assert.equal(reset.available, false, "resetting the override does not open a closed day");
  assert.equal(reset.inventoryOverride, null);
  assert.equal((await changeDay({ available: true })).inventory, 3);
  const day = await pg.query("select price, min_nights from calendar_days where room_type_id = $1", [roomTypeId]);
  assert.deepEqual(day.rows[0], { price: 120, min_nights: 2 });
  console.log("PASS  host calendar inheritance, explicit overrides, closure and opt-in reset");

  // A live listing with no rooms isolates the policy query from rate-plan fixtures.
  await pg.exec(`
    alter table hotels add column slug text, add column destination_id text, add column rating numeric,
                       add column review_count int, add column highlights jsonb;
    alter table room_types add column sort_order int;
    create table destinations(id text, slug text, name text, region text);
    create table hotel_images(hotel_id text, url text, alt text, sort_order int, source_url text,
                              author text, license text, license_url text, is_illustrative boolean);
    create table amenities(id int, name text);
    create table hotel_amenities(hotel_id text, amenity_id int);
    create table reviews(id text, hotel_id text, author text, country text, score numeric, title text,
                         body text, stay_date date, hidden boolean, created_at timestamptz);
    insert into destinations values ('dest','demo','Demo','Demo');
    insert into hotels(id,status,slug,destination_id,highlights)
      values ('pets','live','demo','dest','["Cho phép thú nuôi"]');
    insert into amenities values (1,'Cho phép thú nuôi');
    insert into hotel_amenities values ('pets',1);
    insert into host_properties values
      ('approved','owner','pets','live','{"pets":true}','2026-01-01'),
      ('draft','owner','pets','in_review','{"pets":false}','2026-02-01');
  `);
  const listing = await getHotelFull("demo");
  assert.equal(listing.policies.pets, "Được phép");
  assert.ok(listing.amenities.includes("Cho phép thú nuôi"));
  assert.equal((await getHotelSummaries()).length, 1, "multiple submissions must not duplicate hotels");
  await pg.exec(`update host_properties set policies = '{"pets":false}' where id = 'approved'`);
  const changed = await getHotelFull("demo");
  assert.equal(changed.policies.pets, "Không được phép");
  assert.equal(changed.highlights.includes("Cho phép thú nuôi"), false);
  assert.equal(changed.amenities.includes("Cho phép thú nuôi"), false);
  await pg.exec(`update host_properties set policies = '{"pets":"true"}' where id = 'approved'`);
  assert.equal((await getHotelFull("demo")).policies.pets, "Không được phép", "only a JSON boolean opts in");
  console.log("PASS  published pet policy, host changes and stale labels");
} finally {
  await pg.close();
}
