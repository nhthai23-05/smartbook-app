// Notification delivery (report UC-07 5, UC-14 6 and the reminders): queued e-mails are sent
// through SMTP, SMS through the simulated provider; failures are retried with a back-off and
// then marked failed; reminders are queued once; bad addresses are skipped. Disposable
// PostgreSQL (PGlite) with the real migrations; no network. Run:
//   node scripts/test-notifications.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { createLoader } from "./lib/load-ts.mjs";

const HOUR = 3_600_000;
const plain = (value) => JSON.parse(JSON.stringify(value));

const migrations = new URL("../supabase/migrations/", import.meta.url);
const files = readdirSync(migrations).filter((name) => /^\d+.*\.sql$/.test(name)).sort();

const pg = new PGlite();
try {
  await pg.exec("create role anon nologin; create role authenticated nologin;");
  for (const file of files) await pg.exec(readFileSync(new URL(file, migrations), "utf8"));

  const db = { dbQuery: async (sql, args) => (await pg.query(sql, args)).rows, withTransaction: (fn) => pg.transaction(fn) };
  const { load } = createLoader({ overrides: { "../db": db } });
  const worker = load("src/lib/notifications/worker.ts");
  const reminders = load("src/lib/notifications/reminders.ts");
  const templates = load("src/lib/notifications/templates.ts");
  const transports = load("src/lib/notifications/transports.ts");

  const q = async (sql, args) => (await pg.query(sql, args)).rows;
  const one = async (sql, args) => (await q(sql, args))[0];
  const queue = async (channel, template, recipient, payload = {}, extra = {}) => (await one(
    `insert into notification_outbox (channel, template, recipient, payload, dedupe_key, scheduled_at)
     values ($1, $2, $3, $4::jsonb, $5, '2026-12-15T04:00:00Z') returning id`, [channel, template, recipient, JSON.stringify(payload), extra.dedupe ?? null])).id;

  const sentMail = [];
  const sentSms = [];
  let mailDown = false;
  const email = { send: async (m) => { if (mailDown) throw new Error("connection refused"); sentMail.push(m); return { ref: `<m${sentMail.length}@test>` }; } };
  const smsLog = [];
  const sms = transports.createSimulatedSms((line) => smsLog.push(line));
  const smsWrapped = { send: async (m) => { const r = await sms.send(m); sentSms.push(m); return r; } };

  // ---------------------------------------------------------------- templates
  for (const name of templates.KNOWN_TEMPLATES) {
    const out = templates.render(name, { code: "SB1", amount: 5, net: 9, cycle: "2026-12-W1" });
    assert.ok(out.subject.length > 0 && out.text.length > 0 && out.sms.length > 0, `${name} renders`);
  }
  assert.match(templates.render("refund_issued", { code: "SB1", amount: 250000, reason: "x" }).text, /250\.000/);
  assert.equal(templates.render("unknown_template", {}).subject, "SmartBook: thông báo");
  assert.equal(transports.smtpConfigured({}), false);
  assert.equal(transports.createSmtpTransport({}), null, "no SMTP settings, no transport");
  assert.equal(transports.smtpConfigured({ SMTP_HOST: "smtp.example.test", SMTP_FROM: "a@example.test" }), true);
  // Email over HTTPS (Brevo) for hosts that block SMTP, such as Railway Hobby.
  assert.equal(transports.createBrevoTransport({}), null, "no API key, no HTTPS transport");
  assert.equal(transports.createBrevoTransport({ BREVO_API_KEY: "k" }), null, "a sender is required");
  assert.equal(transports.createEmailTransport({}), null, "nothing configured, mail stays queued");
  const sent = [];
  const brevo = transports.createBrevoTransport(
    { BREVO_API_KEY: "secret-key", SMTP_FROM: "SmartBook <sender@example.test>" },
    async (url, init) => { sent.push({ url, init }); return Response.json({ messageId: "<m1@brevo>" }, { status: 201 }); },
  );
  assert.equal((await brevo.send({ to: "guest@example.test", subject: "Xin chào", text: "Nội dung" })).ref, "<m1@brevo>");
  assert.equal(sent[0].url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(sent[0].init.headers["api-key"], "secret-key");
  assert.equal(sent[0].init.body, JSON.stringify({
    sender: { name: "SmartBook", email: "sender@example.test" }, to: [{ email: "guest@example.test" }], subject: "Xin chào", textContent: "Nội dung",
  }));
  const refused = transports.createBrevoTransport(
    { BREVO_API_KEY: "k", EMAIL_FROM: "sender@example.test" },
    async () => Response.json({ code: "unauthorized", message: "Key not found" }, { status: 401 }),
  );
  await assert.rejects(refused.send({ to: "g@example.test", subject: "s", text: "t" }), /brevo 401: Key not found/);
  assert.ok(transports.createEmailTransport({ BREVO_API_KEY: "k", SMTP_FROM: "a@example.test", SMTP_HOST: "smtp.example.test" }), "the API wins over SMTP when both are set");
  console.log("PASS  every template renders and SMTP is optional");

  // ---------------------------------------------------------------- delivery
  const t0 = new Date("2026-12-15T05:00:00Z");
  const mailId = await queue("email", "refund_issued", "guest@example.test", { code: "SB1", amount: 1000, reason: "huy" });
  const smsId = await queue("sms", "checkin_reminder", "0901234567", { code: "SB1", checkIn: "2026-12-16" });
  const badMail = await queue("email", "refund_issued", "not-an-address");
  const badPhone = await queue("sms", "checkin_reminder", "abc");
  const out = plain(await worker.deliverPending({ email, sms: smsWrapped, now: t0 }));
  assert.deepEqual(out, { sent: 2, failed: 0, retried: 0, skipped: 2 });
  const mail = await one("select status, subject, body, provider_ref, sent_at from notification_outbox where id = $1", [mailId]);
  assert.equal(mail.status, "sent");
  assert.match(mail.subject, /SB1/);
  assert.match(mail.provider_ref, /^<m1@/);
  assert.equal(sentMail[0].to, "guest@example.test");
  const text = await one("select status, provider_ref, body from notification_outbox where id = $1", [smsId]);
  assert.equal(text.status, "sent");
  assert.match(text.provider_ref, /^SIM-SMS-/);
  assert.match(smsLog[0], /0901234567/);
  for (const id of [badMail, badPhone]) {
    const row = await one("select status, last_error from notification_outbox where id = $1", [id]);
    assert.deepEqual([row.status, row.last_error], ["skipped", "invalid_recipient"]);
  }
  assert.deepEqual(plain(await worker.deliverPending({ email, sms: smsWrapped, now: t0 })), { sent: 0, failed: 0, retried: 0, skipped: 0 }, "nothing is sent twice");
  console.log("PASS  e-mail goes by SMTP, SMS by the simulator, bad recipients are skipped");

  // ---------------------------------------------------------------- unconfigured SMTP leaves e-mail queued
  const waiting = await queue("email", "refund_issued", "wait@example.test");
  const smsOnly = plain(await worker.deliverPending({ email: null, sms: smsWrapped, now: t0 }));
  assert.equal(smsOnly.sent, 0);
  assert.equal((await one("select status from notification_outbox where id = $1", [waiting])).status, "pending");
  assert.deepEqual(plain(await worker.deliverPending({ email: null, sms: null, now: t0 })), { sent: 0, failed: 0, retried: 0, skipped: 0 });
  console.log("PASS  without SMTP, e-mail waits instead of being lost");

  // ---------------------------------------------------------------- retry, back-off, failure
  mailDown = true;
  let clock = t0;
  const outcomes = [];
  for (let attempt = 1; attempt <= worker.MAX_ATTEMPTS; attempt += 1) {
    outcomes.push(plain(await worker.deliverPending({ email, sms: smsWrapped, now: clock })));
    const row = await one("select status, attempts, scheduled_at, last_error from notification_outbox where id = $1", [waiting]);
    assert.equal(row.attempts, attempt);
    assert.equal(row.last_error, "connection refused");
    // Not due again straight away.
    assert.deepEqual(plain(await worker.deliverPending({ email, sms: smsWrapped, now: clock })), { sent: 0, failed: 0, retried: 0, skipped: 0 });
    clock = new Date(new Date(row.scheduled_at).getTime() + 1000);
  }
  assert.deepEqual(outcomes.slice(0, 4).map((o) => o.retried), [1, 1, 1, 1]);
  assert.equal(outcomes[4].failed, 1, "the last attempt marks the message failed");
  assert.equal((await one("select status from notification_outbox where id = $1", [waiting])).status, "failed");
  mailDown = false;
  assert.equal(plain(await worker.deliverPending({ email, sms: smsWrapped, now: new Date(clock.getTime() + HOUR) })).sent, 0, "a failed message is not retried again");
  console.log("PASS  a failing server is retried with back-off, then the message is marked failed");

  // ---------------------------------------------------------------- a message that came back after a crash
  const stuck = await queue("email", "refund_issued", "stuck@example.test");
  await worker.deliverPending({ email: { send: async () => { throw new Error("boom"); } }, sms: null, now: clock });
  const afterCrash = await one("select attempts, scheduled_at from notification_outbox where id = $1", [stuck]);
  assert.equal(afterCrash.attempts, 1);
  assert.ok(new Date(afterCrash.scheduled_at) > clock, "the lease moves the next try into the future");
  console.log("PASS  a leased message is not picked up by a second worker straight away");

  // ---------------------------------------------------------------- reminders
  await q("insert into destinations (slug, name, region, lat, lng) values ('d', 'D', 'R', 1, 1)");
  const destination = (await one("select id from destinations limit 1")).id;
  const hotel = (await one(
    `insert into hotels (slug, name, destination_id, type, stars, rating, address, lat, lng, description, price_from, original_price_from)
     values ('h', 'H', $1, 'hotel', 3, 8, 'x', 1, 1, 'x', 100, 100) returning id`, [destination])).id;
  const room = (await one(
    `insert into room_types (hotel_id, name, size_m2, bed, price, original_price, rooms_left, max_guests, tax_rate, refundable)
     values ($1, 'R', 20, 'Double', 100000, 100000, 3, 2, 0.1, true) returning id`, [hotel])).id;
  const now = new Date("2026-12-15T05:00:00Z"); // 12:00 in Vietnam
  const book = async (code, checkIn, status, extra = {}) => {
    const booking = (await one(
      `insert into bookings (code, hotel_id, room_type_id, check_in, check_out, nights, guests, rooms, room_total, tax_total, total, status,
                             guest_name, guest_email, guest_phone, channel)
       values ($1, $2, $3, $4::date, $4::date + 1, 1, 2, 1, 100000, 10000, 110000, $5, 'G', $6, $7, $8) returning id`,
      [code, hotel, room, checkIn, status, extra.email === undefined ? `${code}@example.test` : extra.email, extra.phone === undefined ? "0900000001" : extra.phone, extra.channel ?? "ONLINE"])).id;
    await q(
      `insert into booking_items (booking_id, item_type, room_type_id, check_in, check_out, quantity, unit_price, line_total, tax_total, status)
       values ($1, 'ROOM', $2, $3::date, $3::date + 1, 1, 100000, 100000, 10000, $4)`,
      [booking, room, checkIn, extra.itemStatus ?? (status === "cancelled" ? "CANCELLED" : "CONFIRMED")]);
    return booking;
  };
  const tomorrow = await book("TOMORROW", "2026-12-16", "confirmed");
  const today = await book("TODAY", "2026-12-15", "confirmed", { phone: null });
  await book("LATER", "2026-12-18", "confirmed");
  await book("YESTERDAY", "2026-12-14", "confirmed");
  await book("CANCELLED", "2026-12-16", "cancelled");
  await book("PENDING", "2026-12-16", "pending_payment", { itemStatus: "PENDING" });
  await book("DESK", "2026-12-16", "confirmed", { channel: "WALK_IN", email: null });

  const partner = "00000000-0000-4000-8000-0000000000a1";
  const vehicle = (await one("select id from vehicles where partner_id = $1 limit 1", [partner])).id;
  const driver = (await one("select id, phone from drivers where partner_id = $1 order by phone limit 1", [partner]));
  const ride = async (booking, hours, status = "ASSIGNED", itemStatus = "CONFIRMED") => {
    const pickup = new Date(now.getTime() + hours * HOUR).toISOString();
    const item = (await one(
      `insert into booking_items (booking_id, item_type, pickup_time, quantity, unit_price, line_total, status)
       values ($1, 'RIDE', $2, 1, 300000, 300000, $3) returning id`, [booking, pickup, itemStatus])).id;
    return (await one(
      `insert into trips (item_id, partner_id, vehicle_id, driver_id, pickup_time, response_deadline, status)
       values ($1, $2, $3, $4, $5, $5, $6) returning id`,
      [item, partner, status === "ASSIGNED" ? vehicle : null, status === "ASSIGNED" ? driver.id : null, pickup, status])).id;
  };
  const soon = await ride(tomorrow, 20);
  await ride(today, 30);
  await ride(today, -2);
  await ride(today, 10, "REQUESTED");
  await ride(today, 5, "ASSIGNED", "CANCELLED");

  const first = plain(await reminders.queueReminders(now));
  assert.deepEqual(first, { checkin: 3, pickup: 3 }, JSON.stringify(first));
  const rows = await q("select template, channel, recipient, dedupe_key from notification_outbox where dedupe_key is not null order by dedupe_key");
  const keys = rows.map((row) => row.dedupe_key);
  assert.ok(keys.includes(`checkin:${tomorrow}:email`) && keys.includes(`checkin:${tomorrow}:sms`));
  assert.ok(keys.includes(`checkin:${today}:email`) && !keys.includes(`checkin:${today}:sms`), "no phone, no SMS");
  assert.equal(rows.filter((row) => row.template === "checkin_reminder").length, 3, "only today's and tomorrow's paid online bookings");
  assert.deepEqual(rows.filter((row) => row.template === "pickup_reminder").map((r) => r.channel).sort(), ["email", "sms"]);
  const driverText = rows.find((row) => row.dedupe_key === `pickup:${soon}:driver`);
  assert.deepEqual([driverText.template, driverText.recipient], ["driver_pickup_reminder", driver.phone]);
  assert.deepEqual(plain(await reminders.queueReminders(now)), { checkin: 0, pickup: 0 }, "a reminder is queued once");
  assert.deepEqual(plain(await reminders.queueReminders(new Date(now.getTime() + 7 * HOUR))), { checkin: 0, pickup: 2 }, "a ride that comes into the window later is reminded once");

  const sentOut = plain(await worker.deliverPending({ email, sms: smsWrapped, now }));
  assert.equal(sentOut.sent, 6, "reminders queued for later are not due yet: " + JSON.stringify(sentOut));
  const pickupMail = sentMail.find((m) => m.subject.includes("nhắc lịch đón"));
  assert.ok(pickupMail, "the guest gets the pickup reminder");
  assert.match(pickupMail.text, /43A-100\.0/, "the reminder carries the driver's plate");
  assert.ok(sentSms.some((m) => m.to === driver.phone), "the driver gets a text");
  console.log("PASS  reminders: check-in and pickup are queued once and delivered");
  console.log("\nNotifications suite passed.");
} finally {
  await pg.close().catch(() => undefined);
}
