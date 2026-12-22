// Drives the search bar on the home page in headless Chrome: dates typed as DD/MM/YYYY (free to
// delete and retype, errors for bad or past dates), the guest/room counters with − and + buttons
// that accept digits only, and the search it sends. Needs a running server (BASE_URL) and Chrome
// (CHROME_PATH). Run: node scripts/test-search-ui.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const chrome = [
  process.env.CHROME_PATH,
  "/snap/bin/chromium",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].find((candidate) => candidate && existsSync(candidate));

if (!chrome) {
  console.log("SKIP  search UI: no Chrome or Chromium found (set CHROME_PATH)");
  process.exit(0);
}

const port = 10300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(path.join(tmpdir(), "smartbook-search-ui-"));
const browser = spawn(chrome, [
  "--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, "--window-size=1400,900", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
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

const q = (testId) => `document.querySelector('[data-testid="${testId}"]')`;

/** Types into a React text input one character at a time, as a keyboard would. */
async function type(testId, value) {
  await evaluate(`(() => {
    const el = ${q(testId)};
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    for (const ch of ${JSON.stringify(value)}) {
      set.call(el, el.value + ch);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  })()`);
  await sleep(50);
}

const value = (testId) => evaluate(`${q(testId)}.value`);
const click = (testId) => evaluate(`${q(testId)}.click()`);
const blur = (testId) => evaluate(`(() => { const el = ${q(testId)}; el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); })()`);

/** Types a DD/MM/YYYY date into the three boxes of a date field. */
async function setDate(prefix, text) {
  const [day = "", month = "", year = ""] = text.split("/");
  await type(`${prefix}-day`, day);
  await type(`${prefix}-month`, month);
  await type(`${prefix}-year`, year);
}
const dateValue = async (prefix) => [await value(`${prefix}-day`), await value(`${prefix}-month`), await value(`${prefix}-year`)].join("/");

function dmy(offsetDays) {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  const pad = (n) => String(n).padStart(2, "0");
  return { text: `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`, iso: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` };
}

try {
  await connect();
  await send("Page.enable");
  await send("Page.navigate", { url: `${BASE}/` });
  await sleep(500);
  // The check-in minimum only appears after hydration. Don't type into the static HTML.
  await waitFor(`${q("search-checkin-day")}?.closest('form')?.querySelector('input[type="date"]')?.min && document.readyState === "complete"`, "interactive search bar");
  // 1. Dates: three separate boxes with the slashes always showing; each can be emptied alone.
  const arrive = dmy(20);
  const leave = dmy(22);
  await setDate("search-checkin", arrive.text);
  assert.equal(await dateValue("search-checkin"), arrive.text, "the three boxes hold day, month and year");
  assert.equal(await evaluate(`${q("search-checkin-day")}.closest('[role=group]').textContent.split('/').length - 1`), 2, "the slashes are always shown");
  const [day, month, year] = arrive.text.split("/");
  await type("search-checkin-day", "");
  assert.equal(await dateValue("search-checkin"), `/${month}/${year}`, "deleting the day leaves month and year where they are");
  await type("search-checkin-day", "ab1x");
  assert.equal(await value("search-checkin-day"), "1", "letters are ignored");
  await type("search-checkin-month", "");
  assert.equal(await dateValue("search-checkin"), `1//${year}`, "deleting the month leaves day and year alone");
  await type("search-checkin-year", "");
  assert.equal(await dateValue("search-checkin"), "1//", "deleting the year leaves the rest alone");
  await setDate("search-checkin", arrive.text);
  await setDate("search-checkout", leave.text);
  assert.equal(await dateValue("search-checkout"), leave.text);
  assert.equal(day.length + month.length + year.length, 8);
  console.log("PASS  dates are typed in three separate boxes and each can be deleted on its own");

  // 2. Errors for impossible and past dates, shown when the guest leaves the field or searches.
  await setDate("search-checkin", "31/02/2027");
  await blur("search-checkin-year");
  await waitFor(q("search-date-error"), "error for a date that does not exist");
  assert.match(await evaluate(`${q("search-date-error")}.textContent`), /không tồn tại/);
  await setDate("search-checkin", "01/01/2020");
  await blur("search-checkin-year");
  await waitFor(`${q("search-date-error")} && /quá khứ/.test(${q("search-date-error")}.textContent)`, "error for a past date");
  await setDate("search-checkin", "01/02/");
  await blur("search-checkin-year");
  await waitFor(`${q("search-date-error")} && /DD\\/MM\\/YYYY/.test(${q("search-date-error")}.textContent)`, "error for an incomplete date");
  await setDate("search-checkin", arrive.text);
  await blur("search-checkin-year");
  await waitFor(`!${q("search-date-error")}`, "error disappears when the date is right");
  console.log("PASS  impossible, past and incomplete dates are rejected with a message");

  // 3. Counters: digits only, − and + buttons, errors for empty and out-of-range values.
  await click("guest-trigger");
  await waitFor(q("guest-adults"), "guest picker");
  assert.equal(await value("guest-adults"), "2");
  await click("guest-adults-plus");
  await click("guest-adults-plus");
  assert.equal(await value("guest-adults"), "4");
  await click("guest-adults-minus");
  assert.equal(await value("guest-adults"), "3");
  await type("guest-children", "a1b");
  assert.equal(await value("guest-children"), "1", "letters are ignored in the counters");
  await type("guest-rooms", "");
  await click("guest-rooms-plus");
  assert.equal(await value("guest-rooms"), "1", "plus on an empty field starts from the minimum");
  assert.equal(await evaluate(`${q("guest-rooms-minus")}.disabled`), true, "cannot go below one room");
  await type("guest-children", "0");
  assert.equal(await evaluate(`${q("guest-children-minus")}.disabled`), true, "children can be zero but not lower");
  console.log("PASS  counters accept digits only and step with − and +");

  await type("guest-adults", "");
  await blur("guest-adults");
  await waitFor(`document.querySelector('#guest-adults-error')`, "error for empty adults");
  await type("guest-adults", "0");
  await blur("guest-adults");
  assert.match(await evaluate(`document.querySelector('#guest-adults-error').textContent`), /ít nhất 1/);
  await type("guest-adults", "99");
  await blur("guest-adults");
  assert.match(await evaluate(`document.querySelector('#guest-adults-error').textContent`), /Tối đa 50/);
  await type("guest-adults", "3");
  console.log("PASS  empty, zero and too many people show an error");

  // 4. Searching sends ISO dates and the typed counts.
  await type("guest-children", "1");
  await type("guest-rooms", "2");
  await blur("guest-rooms");
  await evaluate(`document.querySelector('#guest-picker button.btn-primary').click()`);
  await waitFor(`!document.querySelector('#guest-picker')`, "picker closes when the numbers are right");
  assert.match(await evaluate(`${q("guest-trigger")}.textContent`), /3 người lớn · 1 trẻ em.*2 phòng/);
  // Editing the check-in on the way moved the check-out, so enter it again.
  await setDate("search-checkout", leave.text);
  await evaluate(`document.querySelector('form button[type="submit"]').click()`);
  await waitFor(`location.pathname === "/search"`, "search page");
  const params = new URLSearchParams(await evaluate("location.search"));
  assert.equal(params.get("checkin"), arrive.iso);
  assert.equal(params.get("checkout"), leave.iso);
  assert.deepEqual([params.get("adults"), params.get("children"), params.get("rooms")], ["3", "1", "2"]);
  // The search page shows the same dates in the bar, in DD/MM/YYYY.
  await waitFor(q("search-checkin-day"), "search bar on the results page");
  assert.equal(await dateValue("search-checkin"), arrive.text);
  console.log("PASS  the search sends ISO dates and the typed numbers, and the bar shows them back");

  console.log("\nSearch UI suite passed.");
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  socket?.close();
  browser.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
