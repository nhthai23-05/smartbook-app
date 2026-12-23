// Run with node scripts/test-booking-confirmation.mjs. No network, pg pool or .env.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import { cache } from "react";
import * as jsx from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// Exercise the actual page and session/receipt queries; only inject named dependencies.
function load(path, imports = {}) {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require(id) {
      if (id === "react/jsx-runtime") return jsx;
      assert.ok(Object.hasOwn(imports, id), `Unexpected import: ${id}`);
      return imports[id];
    },
  }, { filename: path });
  return exports;
}

const pg = new PGlite();
try {
  await pg.exec(`
    create table users(id text primary key, email text, full_name text, role text);
    create table sessions(user_id text, token_hash text, expires_at timestamptz);
    create table hotels(id text primary key, name text, status text);
    create table room_types(id text primary key, name text);
    create table bookings(id text primary key, code text unique, user_id text, hotel_id text,
      check_in date, check_out date, nights int, guests int, rooms int, total int,
      status text, guest_name text, guest_email text, guest_phone text, expires_at timestamptz);
    alter table bookings add column channel text default 'ONLINE';
    create table booking_events(booking_id text, event_type text, metadata jsonb, created_at timestamptz);
    create table booking_items(id text primary key, booking_id text, item_type text,
      room_type_id text, quantity int, status text default 'CONFIRMED', check_in date, check_out date,
      created_at timestamptz default now());
    create table payments(booking_id text, status text, created_at timestamptz default now());
    create table refunds(booking_id text, amount int, status text);
    insert into users values
      ('owner','owner@example.test','Owner','customer'),
      ('other','guest@example.test','Other','customer');
    insert into hotels values ('h','Seaside','paused');
    insert into room_types values ('r','Double');
    insert into bookings values
      ('b1','SB-DEMO-0002','owner','h','2027-04-01','2027-04-03',2,3,2,4400000,
       'confirmed','Demo Guest','guest@example.test','private-phone', null);
    insert into booking_items values ('i1','b1','ROOM','r',2, now());
  `);
  for (const [token, user, expires] of [
    ["first", "owner", "1 day"], ["second", "owner", "1 day"],
    ["expired", "owner", "-1 day"], ["third", "other", "1 day"],
  ]) {
    await pg.query("insert into sessions values ($1, $2, now() + $3::interval)", [
      user, createHash("sha256").update(token).digest("hex"), expires,
    ]);
  }

  let session;
  const db = { dbQuery: async (sql, args) => (await pg.query(sql, args)).rows };
  const auth = load("lib/auth-server.ts", {
    "server-only": {},
    react: { cache },
    "next/headers": {
      cookies: async () => ({ get: (key) => key === "smartbook_session" && { value: session } }),
    },
    "next/navigation": { redirect: (url) => { throw new Error(url); } },
    "node:crypto": { createHash },
    "./request": { clientIpFromHeaders: () => null },
    "./db": db,
    "./auth-shared": load("lib/auth-shared.ts"),
  });
  const lookup = load("lib/booking-confirmation.ts", {
    "server-only": {}, "./auth-server": auth, "./db": db,
    "./booking-sql": load("lib/booking-sql.ts"),
    "./transport/trips": { loadBookedRides: async () => [] },
    "./format": load("lib/format.ts"),
    "./guarantee/queries": { loadBookingIncidents: async () => [] },
  });
  const icons = load("components/icons.tsx");
  const view = load("components/booking-confirmation.tsx", {
    "next/link": { default: "a" },
    "@/lib/format": load("lib/format.ts"),
    "./booking-payment": { BookingPayment: () => null },
    "./booking-incidents": { BookingIncidents: () => null },
    "./booking-steps": load("components/booking-steps.tsx", { "./icons": icons }),
    "./icons": icons,
  });
  const page = load("app/(site)/booking/confirmation/page.tsx", {
    "@/components/booking-confirmation": view,
    "@/lib/booking-confirmation": lookup,
  });
  const render = async (code) =>
    renderToStaticMarkup(await page.default({ searchParams: Promise.resolve({ code }) }));
  const code = "SB-DEMO-0002";
  const login = "/login?next=" + encodeURIComponent(`/booking/confirmation?code=${code}`);
  await assert.rejects(render(code), { message: login });
  session = "expired";
  await assert.rejects(render(code), { message: login });

  session = "first";
  const receipt = await lookup.getBookingConfirmation(code);
  assert.deepEqual({ ...receipt }, {
    id: "b1", asGuest: false, expiresAt: null, paymentStatus: null, refundAmount: 0, rides: [], reportableRooms: [], incidents: [],
    code, hotelName: "Seaside", roomName: "Double × 2", checkIn: "2027-04-01",
    checkOut: "2027-04-03", nights: 2, guests: 3, rooms: 2, total: 4400000,
    status: "confirmed", guestName: "Demo Guest", guestEmail: "guest@example.test",
  });
  const first = await render(code);
  assert.match(first, /Đặt phòng thành công!/);
  assert.match(first, /3 khách · 2 phòng/);
  assert.match(first, /4\.400\.000/);
  assert.doesNotMatch(first, /private-phone/);
  session = "second";
  assert.equal(await render(code), first, "same owner on a second device, no browser storage");

  session = "third"; // The guest email matches this user; the booking owner does not.
  const missing = await render("SB-MISSING");
  assert.equal(await render(code), missing);
  assert.equal(await render(undefined), missing);
  assert.doesNotMatch(missing, /SB-DEMO|Demo Guest|guest@example|Seaside|4\.400\.000/);
  session = "first";
  assert.equal(await render([code, code]), missing);
  assert.equal(await render("SB-MISSING"), missing, "do not return a different booking by this user");
  for (const [status, heading] of [
    ["pending_payment", "Hoàn tất đặt phòng"],
    ["partially_cancelled", "Đặt phòng đã hủy một phần"],
    ["cancelled", "Đặt phòng đã hủy"],
    ["expired", "Đã hết thời gian giữ phòng"],
    ["unfulfillable", "Không còn phòng cho đặt phòng này"],
    ["completed", "Kỳ nghỉ đã hoàn tất"],
  ]) {
    await pg.query("update bookings set status = $1 where code = $2", [status, code]);
    const html = await render(code);
    assert.ok(html.includes(heading));
    assert.doesNotMatch(html, /Đặt phòng thành công!/);
  }
  console.log("PASS  booking confirmation: session, owner, second device, missing code and status");
} finally {
  await pg.close();
}
