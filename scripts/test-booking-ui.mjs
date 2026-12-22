// Drives the real booking pages in headless Chrome/Chromium over the DevTools protocol:
// pick two room types, hold them, watch the countdown, confirm. Needs a running server
// (BASE_URL), DATABASE_URL, SMOKE_EMAIL/SMOKE_PASSWORD and a Chrome binary
// (CHROME_PATH, or a common install). Run: node scripts/test-booking-ui.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { Client } from "pg";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const { SMOKE_EMAIL: email, SMOKE_PASSWORD: password, DATABASE_URL: connectionString } = process.env;
const chrome = [
  process.env.CHROME_PATH,
  "/snap/bin/chromium",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].find((candidate) => candidate && existsSync(candidate));

if (!email || !password || !connectionString) {
  console.error("Cần SMOKE_EMAIL, SMOKE_PASSWORD và DATABASE_URL.");
  process.exit(1);
}
if (!chrome) {
  console.log("SKIP  booking UI: no Chrome or Chromium found (set CHROME_PATH)");
  process.exit(0);
}

const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(path.join(tmpdir(), "smartbook-ui-"));
const browser = spawn(chrome, [
  "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, "--window-size=1280,1000", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const db = new Client({
  connectionString,
  ssl: connectionString.includes("sslmode=") ? undefined : { rejectUnauthorized: false },
});
let socket;
let nextId = 1;
const pending = new Map();
let createdBooking = "";

async function connect() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = targets.find((target) => target.type === "page");
      if (page) {
        socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          socket.onopen = resolve;
          socket.onerror = reject;
        });
        socket.onmessage = (event) => {
          const message = JSON.parse(event.data);
          if (message.id && pending.has(message.id)) {
            pending.get(message.id)(message);
            pending.delete(message.id);
          }
        };
        return;
      }
    } catch {
      // The browser is still starting.
    }
    await sleep(250);
  }
  throw new Error("Chrome did not start");
}

function send(method, params = {}) {
  const id = nextId++;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve) => pending.set(id, resolve));
}

async function evaluate(expression) {
  const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "evaluate failed");
  return result.result.value;
}

async function waitFor(expression, label, timeout = 20_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await evaluate(`Boolean(${expression})`).catch(() => false)) return;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function open(url) {
  await send("Page.navigate", { url: `${BASE}${url}` });
  await sleep(300);
  await waitFor('document.readyState === "complete"', `load ${url}`);
}

// SCREENSHOT_DIR=/some/folder keeps a picture of each step for a visual check.
async function shot(name) {
  if (!process.env.SCREENSHOT_DIR) return;
  mkdirSync(process.env.SCREENSHOT_DIR, { recursive: true });
  const { result } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(process.env.SCREENSHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
}

const setSelect = (testId, value) => evaluate(`(() => {
  const select = document.querySelector('[data-testid="${testId}"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(select, '${value}');
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return select.value;
})()`);

try {
  await db.connect();
  const checkIn = "2028-03-10";
  const checkOut = "2028-03-12";
  const hotel = (await db.query(
    `select h.slug from hotels h
     join room_types a on a.hotel_id = h.id
     join room_types b on b.hotel_id = h.id and b.id <> a.id
     where h.status = 'live' and a.rooms_left >= 1 and b.rooms_left >= 1
       and a.max_guests >= 2 and b.max_guests >= 2
       and not exists (select 1 from calendar_days c where c.room_type_id in (a.id, b.id)
                       and c.date >= $1::date and c.date < $2::date)
       and not exists (select 1 from booking_items i where i.room_type_id in (a.id, b.id)
                       and i.status in ('PENDING','CONFIRMED') and i.check_in < $2::date and i.check_out > $1::date)
     limit 1`, [checkIn, checkOut])).rows[0];
  assert.ok(hotel, "no property with two free room types for the test dates");

  await connect();
  await send("Page.enable");
  await open("/login");
  const login = await evaluate(`fetch('/api/auth/login', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)} })
  }).then((r) => r.status)`);
  assert.equal(login, 200, "login failed");

  // 1. Two room types on the detail page.
  await open(`/hotel/${hotel.slug}?checkin=${checkIn}&checkout=${checkOut}&adults=2&children=0&rooms=1#rooms`);
  await waitFor('document.querySelector(\'[data-testid="room-qty-0"]\')', "room quantity selects");
  const roomCount = await evaluate(`document.querySelectorAll('[data-testid^="room-qty-"]').length`);
  assert.ok(roomCount >= 2, "property has several room types");
  const names = await evaluate(`[...document.querySelectorAll('[data-testid^="room-card-"] h3')].map((h) => h.textContent)`);
  // Start from nothing, then pick one of each of the first two types.
  for (let index = 0; index < roomCount; index += 1) await setSelect(`room-qty-${index}`, "0");
  await setSelect("room-qty-0", "1");
  await setSelect("room-qty-1", "1");
  await waitFor('document.querySelector(\'[data-testid="room-book"]\')', "book link");
  const summary = await evaluate(`document.querySelector('[data-testid="room-book"]').closest('aside').textContent`);
  assert.ok(summary.includes(names[0]) && summary.includes(names[1]), "summary lists both room types");
  assert.match(summary, /2 phòng/);
  await shot("1-room-table");
  console.log("PASS  room table: two room types in one selection");

  // 2. Guest details, then the rooms are held.
  await evaluate(`document.querySelector('[data-testid="room-book"]').click()`);
  await waitFor('location.pathname.startsWith("/booking/") && document.querySelector(\'[data-testid="booking-submit"]\')', "checkout form");
  assert.match(await evaluate("location.search"), /sel=/);
  await evaluate(`(() => {
    const box = document.querySelector('[data-testid="terms"]');
    if (!box.checked) box.click();
  })()`);
  const side = await evaluate(`document.querySelector('aside').textContent`);
  assert.ok(side.includes(names[0]) && side.includes(names[1]), "checkout lists both room types");
  // A car transfer joins the same booking (UC-05); its price is added to the total.
  await evaluate(`document.querySelector('[data-testid="add-transfer"]').click()`);
  await waitFor('document.querySelector(\'[data-testid="ride-vehicle"]\')', "vehicle types");
  assert.equal(await evaluate(`document.querySelector('[data-testid="ride-pickup-date"]').value + 'T' + document.querySelector('[data-testid="ride-pickup-time"]').value`), "2028-03-10T14:00", "pickup suggested at check-in time");
  await evaluate(`document.querySelector('[data-testid="ride-vehicle"]').click()`);
  await waitFor('document.querySelector(\'[data-testid="ride-summary"]\')', "ride summary");
  const withRide = await evaluate(`document.querySelector('aside').textContent`);
  assert.match(withRide, /Xe đưa đón/);
  await shot("1b-transfer-picked");
  await evaluate(`document.querySelector('[data-testid="booking-submit"]').click()`);
  await waitFor('location.pathname === "/booking/confirmation" && document.querySelector(\'[data-testid="hold-countdown"]\')', "payment step");
  const code = await evaluate(`new URLSearchParams(location.search).get('code')`);
  createdBooking = (await db.query("select id from bookings where code = $1", [code])).rows[0]?.id ?? "";
  assert.ok(createdBooking, "booking saved");
  const countdown = await evaluate(`document.querySelector('[data-testid="hold-countdown"]').textContent`);
  assert.match(countdown, /(9:[0-5]\d|10:00)/, countdown);
  assert.match(await evaluate("document.body.textContent"), /Hoàn tất đặt phòng/);
  const rows = (await db.query("select status, quantity from booking_items where booking_id = $1 and item_type = 'ROOM' order by quantity", [createdBooking])).rows;
  assert.deepEqual(rows.map((row) => row.status), ["PENDING", "PENDING"]);
  const ride = (await db.query("select status, line_total, passengers from booking_items where booking_id = $1 and item_type = 'RIDE'", [createdBooking])).rows;
  assert.equal(ride.length, 1, "the transfer is an item of the same booking");
  assert.equal(ride[0].status, "PENDING");
  assert.match(await evaluate("document.body.textContent"), /Xe đưa đón|Xe \d+ chỗ/);
  await shot("2-payment-step");
  console.log("PASS  checkout holds both rooms and shows the countdown");

  // 3. The timer ticks, then confirming books the rooms.
  const before = await evaluate(`document.querySelector('[data-testid="hold-countdown"]').textContent`);
  await sleep(2200);
  const after = await evaluate(`document.querySelector('[data-testid="hold-countdown"]').textContent`);
  assert.notEqual(before, after, "countdown is running");
  await evaluate(`document.querySelector('[data-testid="booking-pay"]').click()`);
  await waitFor('location.pathname === "/payment/mock" && document.querySelector(\'[data-testid="mock-pay"]\')', "payment page");
  await shot("2b-payment-page");
  const gatewayShown = await evaluate("document.body.textContent");
  const total = (await db.query("select total from bookings where id = $1", [createdBooking])).rows[0].total;
  const shownAmount = Number(gatewayShown.match(/Số tiền\s*([\d.]+)/)?.[1]?.replaceAll(".", ""));
  assert.equal(shownAmount, total, "the gateway page shows the locked total, rooms and ride");
  // A failed attempt returns to the booking, which keeps its rooms and offers another try.
  await evaluate(`document.querySelector('[data-testid="mock-fail"]').click()`);
  await waitFor('location.pathname === "/booking/confirmation" && document.querySelector(\'[data-testid="payment-failed"]\')', "failed attempt");
  assert.equal((await db.query("select status from bookings where id = $1", [createdBooking])).rows[0].status, "pending_payment");
  console.log("PASS  a failed payment keeps the hold and offers a retry");
  await evaluate(`document.querySelector('[data-testid="booking-pay"]').click()`);
  await waitFor('location.pathname === "/payment/mock" && document.querySelector(\'[data-testid="mock-pay"]\')', "second payment page");
  await evaluate(`document.querySelector('[data-testid="mock-pay"]').click()`);
  await waitFor('document.body.textContent.includes("Đặt phòng thành công!")', "confirmed page");
  await shot("3-confirmed");
  const status = (await db.query("select status from bookings where id = $1", [createdBooking])).rows[0].status;
  assert.equal(status, "confirmed");
  await waitFor('document.querySelector(\'[data-testid="ride-item"]\')', "ride on the confirmation");
  assert.match(await evaluate(`document.querySelector('[data-testid="ride-status"]').textContent`), /chờ đối tác/i);
  assert.equal((await db.query("select count(*)::int as n from trips t join booking_items i on i.id = t.item_id where i.booking_id = $1", [createdBooking])).rows[0].n, 1, "the partner has a trip request");
  console.log("PASS  paying at the gateway turns the hold into a confirmed booking");

  console.log("\nBooking UI suite passed.");
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (createdBooking) {
    await db.query("delete from trips where item_id in (select id from booking_items where booking_id = $1)", [createdBooking]).catch(() => {});
    await db.query("delete from payments where booking_id = $1", [createdBooking]).catch(() => {});
    await db.query("update bookings set status = 'cancelled', cancelled_at = now() where id = $1", [createdBooking]).catch(() => {});
    await db.query("update booking_items set status = 'CANCELLED' where booking_id = $1", [createdBooking]).catch(() => {});
  }
  await db.end().catch(() => {});
  socket?.close();
  browser.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
