// Drives the car-transfer part of the checkout form in headless Chrome (UC-05): free typing in the
// passenger and luggage fields with errors, the property's name instead of "Khu vực …", a pickup
// address of the guest's own, 30-minute pickup slots inside the stay, and warnings that clash with
// the room times. Nothing is booked. Needs a running server (BASE_URL), DATABASE_URL,
// SMOKE_EMAIL/SMOKE_PASSWORD and Chrome (CHROME_PATH). Run: node scripts/test-transfer-ui.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
  console.log("SKIP  transfer UI: no Chrome or Chromium found (set CHROME_PATH)");
  process.exit(0);
}

const port = 9800 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(path.join(tmpdir(), "smartbook-ride-ui-"));
const browser = spawn(chrome, [
  "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, "--window-size=1280,1100", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const db = new Client({
  connectionString,
  ssl: connectionString.includes("sslmode=") ? undefined : { rejectUnauthorized: false },
});
let socket;
let nextId = 1;
const pending = new Map();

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

const q = (testId) => `document.querySelector('[data-testid="${testId}"]')`;

/** Sets a React-controlled text/date input or select the way a user's typing would. */
const setValue = (testId, value) => evaluate(`(() => {
  const el = ${q(testId)};
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  return el.value;
})()`);

/** Sets an ISO date (YYYY-MM-DD) by typing it into the three boxes of a date field. */
const setIsoDate = async (testId, iso) => {
  const [year, month, day] = iso.split("-");
  await setValue(`${testId}-day`, day);
  await setValue(`${testId}-month`, month);
  await setValue(`${testId}-year`, year);
};

const text = (testId) => evaluate(`${q(testId)}?.textContent ?? null`);

try {
  await db.connect();
  const checkIn = "2028-03-10";
  const checkOut = "2028-03-12";
  const found = (await db.query(
    `select h.slug, a.id as room_id, h.name from hotels h
     join room_types a on a.hotel_id = h.id
     where h.status = 'live' and a.rooms_left >= 1 and a.max_guests >= 2
       and exists (select 1 from route_fares rf join partners p on p.id = rf.partner_id and p.status = 'ACTIVE'
                   where rf.destination_id = h.destination_id and rf.active)
       and not exists (select 1 from calendar_days c where c.room_type_id = a.id and c.date >= $1::date and c.date < $2::date)
       and not exists (select 1 from booking_items i where i.room_type_id = a.id
                       and i.status in ('PENDING','CONFIRMED') and i.check_in < $2::date and i.check_out > $1::date)
     limit 1`, [checkIn, checkOut])).rows[0];
  assert.ok(found, "no property with a free room and an active transfer fare for the test dates");

  await connect();
  await send("Page.enable");
  await open("/login");
  const login = await evaluate(`fetch('/api/auth/login', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ email: ${JSON.stringify(email)}, password: ${JSON.stringify(password)} })
  }).then((r) => r.status)`);
  assert.equal(login, 200, "login failed");

  await open(`/booking/${found.slug}?checkin=${checkIn}&checkout=${checkOut}&adults=2&children=0&rooms=1&sel=${found.room_id}%3A1`);
  await waitFor(q("add-transfer"), "transfer checkbox");
  await evaluate(`${q("add-transfer")}.click()`);
  await waitFor(q("ride-vehicle"), "vehicle types");

  // 1. Passenger and luggage fields can be emptied and retyped; bad numbers show an error.
  assert.equal(await evaluate(`${q("ride-passengers")}.value`), "2");
  await setValue("ride-passengers", "");
  await waitFor(q("ride-passengers-error"), "error for an empty passenger field");
  assert.equal(await evaluate(`${q("ride-passengers")}.value`), "", "the field stays empty so it can be retyped");
  assert.ok(await evaluate(`Boolean(${q("ride-fix-occupancy")})`), "vehicle list is replaced by a hint");
  await setValue("ride-passengers", "0");
  assert.match(await text("ride-passengers-error"), /ít nhất 1/);
  await setValue("ride-passengers", "99");
  assert.match(await text("ride-passengers-error"), /Tối đa 16/);
  await setValue("ride-luggage", "");
  assert.match(await text("ride-luggage-error"), /nhập 0 nếu không có/);
  await setValue("ride-passengers", "3");
  await setValue("ride-luggage", "2");
  await waitFor(`${q("ride-vehicle")} && !${q("ride-passengers-error")} && !${q("ride-luggage-error")}`, "valid numbers bring the vehicles back");
  console.log("PASS  passengers and luggage: free typing, errors for empty, zero and too many");

  // 2. The property's name replaces "Khu vực …" on the route buttons and the guest can choose the point.
  const chips = await evaluate(`[...document.querySelectorAll('[data-testid^="ride-direction-"]')].map((e) => e.textContent)`);
  assert.ok(chips.length === 2 && chips.every((chip) => chip.includes(found.name) && !/Khu vực/.test(chip)), chips.join(" | "));
  assert.ok(await evaluate(`Boolean(${q("ride-place-hub")})`), "the fare's own airport/station is offered");
  await evaluate(`${q("ride-place-other")}.click()`);
  await waitFor(q("ride-address-error"), "address required");
  await evaluate(`${q("ride-vehicle")}.click()`);
  await sleep(300);
  assert.equal(await evaluate(`Boolean(${q("ride-summary")})`), false, "no ride is added while the address is missing");
  await setValue("ride-address", "12 Nguyễn Huệ, Phường 1");
  await waitFor(`!${q("ride-address-error")} && ${q("ride-summary")}`, "ride summary with the address");
  const summary = await text("ride-summary");
  assert.ok(summary.includes("12 Nguyễn Huệ, Phường 1") && summary.includes(found.name), summary);
  assert.ok(!/Khu vực/.test(summary), "no generic area name in the summary");
  console.log("PASS  route shows the hotel name and accepts the guest's own pickup address");

  // 3. Pickup date is limited to the stay and the time comes in 30-minute slots.
  assert.equal(await evaluate(`${q("ride-pickup-date")}.min`), checkIn);
  assert.equal(await evaluate(`${q("ride-pickup-date")}.max`), checkOut);
  assert.equal(await evaluate(`${q("ride-pickup-date")}.value + 'T' + ${q("ride-pickup-time")}.value`), `${checkIn}T14:00`);
  const slots = await evaluate(`[...${q("ride-pickup-time")}.options].map((o) => o.value).filter(Boolean)`);
  assert.equal(slots.length, 48);
  assert.ok(slots.every((slot) => /^\d\d:(00|30)$/.test(slot)), "every slot is on the hour or the half hour");
  await setIsoDate("ride-pickup-date", "2028-03-20");
  await waitFor(q("ride-pickup-error"), "date outside the stay");
  assert.match(await text("ride-pickup-error"), /thời gian lưu trú/);
  assert.equal(await evaluate(`Boolean(${q("ride-summary")})`), false, "a date outside the stay is not added to the booking");
  await setIsoDate("ride-pickup-date", checkIn);
  await waitFor(`!${q("ride-pickup-error")} && ${q("ride-summary")}`, "date back inside the stay");
  console.log("PASS  pickup is limited to the stay and uses 30-minute slots");

  // 4. Times that clash with the room produce a warning but do not block the booking.
  await setValue("ride-pickup-time", "10:00");
  await waitFor(q("ride-pickup-warning"), "warning for arriving before check-in");
  assert.match(await text("ride-pickup-warning"), /sớm hơn giờ nhận phòng/);
  assert.ok(await evaluate(`Boolean(${q("ride-summary")})`), "a warning keeps the ride in the booking");
  await evaluate(`${q("ride-direction-from_property")}.click()`);
  await waitFor(`${q("ride-pickup-date")}.value === "${checkOut}"`, "departure is dated on check-out");
  await setValue("ride-pickup-time", "15:30");
  await waitFor(q("ride-pickup-warning"), "warning for leaving after check-out");
  assert.match(await text("ride-pickup-warning"), /muộn hơn giờ trả phòng/);
  console.log("PASS  clashes with check-in and check-out times are warned about");

  console.log("\nTransfer UI suite passed.");
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  await db.end().catch(() => {});
  socket?.close();
  browser.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
