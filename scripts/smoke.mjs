import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const hotels = JSON.parse(
  readFileSync(fileURLToPath(new URL("../src/data/hotels.json", import.meta.url)), "utf8"),
);
const sample = hotels[0];
const room = sample.rooms[0];

function futureDate(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const checkIn = futureDate(10);
const checkOut = futureDate(12);

let passed = 0;
let failed = 0;

async function request(path, init = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  return { response, body: await response.text() };
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
    passed += 1;
  } catch (error) {
    console.error(`FAIL  ${name}\n      ${error.message}`);
    failed += 1;
  }
}

function json(body) {
  return { "Content-Type": "application/json", body: JSON.stringify(body) };
}

function bookingBody(overrides = {}) {
  return {
    hotelId: sample.id,
    roomTypeId: room.id,
    checkIn,
    checkOut,
    guests: 2,
    rooms: 1,
    guestName: "Smoke Tester",
    guestEmail: "smoke@smartbook.test",
    ...overrides,
  };
}

await test("home returns 200", async () => {
  const { response } = await request("/");
  assert.equal(response.status, 200);
});

await test("search returns 200", async () => {
  const { response, body } = await request(`/search?checkin=${checkIn}&checkout=${checkOut}`);
  assert.equal(response.status, 200);
  assert.match(body, /kết quả/i);
});

await test("search sanitizes malformed dates and numeric params", async () => {
  const { response, body } = await request(
    "/search?checkin=2026-99-99&checkout=bad&adults=0&children=99&rooms=999&page=-4&rating=99",
  );
  assert.equal(response.status, 200);
  assert.doesNotMatch(body, /RangeError|Invalid time value/);
  assert.match(body, /kết quả/i);
});

await test("hotel detail returns 200", async () => {
  const { response, body } = await request(
    `/hotel/${sample.slug}?checkin=${checkIn}&checkout=${checkOut}`,
  );
  assert.equal(response.status, 200);
  assert.match(body, /Xem tất cả/);
});

await test("unknown hotel returns 404", async () => {
  const { response } = await request("/hotel/does-not-exist");
  assert.equal(response.status, 404);
});

await test("unknown booking hotel returns 404", async () => {
  const { response } = await request("/booking/does-not-exist?room=nope");
  assert.equal(response.status, 404);
});

await test("invalid room returns 404", async () => {
  const { response } = await request(`/booking/${sample.slug}?room=nope`);
  assert.equal(response.status, 404);
});

await test("missing room redirects to hotel rooms", async () => {
  const { response } = await request(`/booking/${sample.slug}`);
  assert.equal(response.status, 307);
  assert.match(response.headers.get("location") ?? "", /#rooms$/);
});

await test("room checkout opens a guest session without login", async () => {
  const { response } = await request(
    `/booking/${sample.slug}?room=${room.id}&qty=1&checkin=${checkIn}&checkout=${checkOut}`,
  );
  assert.equal(response.status, 200);
  const guest = response.headers.getSetCookie().find((value) => value.startsWith("smartbook_checkout="));
  assert.ok(guest && /HttpOnly/i.test(guest) && /SameSite=Lax/i.test(guest));
});

await test("host, admin and account require login", async () => {
  for (const path of ["/host", "/admin", "/admin/transport", "/admin/incidents", "/admin/finance", "/admin/reports", "/host/front-desk", "/host/reports", "/host/kiosk", "/partner", "/partner/fleet", "/partner/reports", "/account"]) {
    const { response } = await request(path);
    assert.equal(response.status, 307, `${path} should redirect`);
    assert.match(response.headers.get("location") ?? "", /\/login\?next=/, `${path} target`);
  }
});

await test("login page returns 200", async () => {
  const { response, body } = await request("/login");
  assert.equal(response.status, 200);
  assert.match(body, /Đăng nhập/);
});

await test("legal privacy page returns 200", async () => {
  const { response } = await request("/legal/privacy");
  assert.equal(response.status, 200);
});

await test("forbidden page returns 200", async () => {
  const { response } = await request("/forbidden");
  assert.equal(response.status, 200);
});

await test("unknown route returns 404", async () => {
  const { response } = await request("/route-that-does-not-exist");
  assert.equal(response.status, 404);
});

await test("auth/me returns null user without session", async () => {
  const { response, body } = await request("/api/auth/me");
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(body).user, null);
});

await test("payment start and hold sweep reject anonymous callers", async () => {
  const pay = await request("/api/bookings/00000000-0000-4000-8000-000000000000/pay", { method: "POST" });
  assert.equal(pay.response.status, 401);
  const sweep = await request("/api/internal/hold-sweep", { method: "POST" });
  assert.equal(sweep.response.status, 401);
  const wrong = await request("/api/internal/hold-sweep", {
    method: "POST",
    headers: { Authorization: "Bearer not-the-secret" },
  });
  assert.equal(wrong.response.status, 401);
});

await test("transfer routes check input and sessions", async () => {
  const noHotel = await request("/api/transfers/options");
  assert.equal(noHotel.response.status, 400);
  const badCount = await request("/api/transfers/options?hotelId=00000000-0000-4000-8000-000000000000&passengers=99");
  assert.equal(badCount.response.status, 400);
  const trip = await request("/api/partner/trips/00000000-0000-4000-8000-000000000000", { method: "POST", ...json({ action: "decline" }) });
  assert.equal(trip.response.status, 401, "partner API needs a session");
  const fleet = await request("/api/partner/vehicles", { method: "POST", ...json({ plateNumber: "X", vehicleType: "X", capacity: 4 }) });
  assert.equal(fleet.response.status, 401);
  const partners = await request("/api/admin/partners", { method: "POST", ...json({ name: "x" }) });
  assert.equal(partners.response.status, 401, "admin transport API needs a session");
  const incident = await request("/api/admin/incidents/00000000-0000-4000-8000-000000000000", { method: "POST", ...json({ action: "confirm" }) });
  assert.equal(incident.response.status, 401, "incident API needs a session");
  const finance = await request("/api/admin/finance/reconcile", { method: "POST", ...json({ cycle: "2025-03-W1" }) });
  assert.equal(finance.response.status, 401, "finance API needs a session");
  const payout = await request("/api/admin/finance/batches/00000000-0000-4000-8000-000000000000", { method: "POST", ...json({ action: "approve" }) });
  assert.equal(payout.response.status, 401, "payout approval needs a session");
  const profile = await request("/api/account/profile");
  assert.equal(profile.response.status, 401, "saved guest details need a session");
  const allotment = await request("/api/host/allotments", { method: "POST", ...json({}) });
  assert.equal(allotment.response.status, 401, "allotments need a session");
  const kioskCall = await request("/api/host/kiosk/check-in", { method: "POST", ...json({ code: "SB-0000-AAAAAA" }) });
  assert.equal(kioskCall.response.status, 401, "kiosk check-in needs a session");
  const desk = await request("/api/host/front-desk/bookings", { method: "POST", ...json({}) });
  assert.equal(desk.response.status, 401, "front desk API needs a session");
  const report = await request("/api/bookings/00000000-0000-4000-8000-000000000000/incidents", { method: "POST", ...json({ type: "DOUBLE_BOOKED" }) });
  assert.equal(report.response.status, 401, "incident reports need a session");
  const fares = await request("/api/admin/route-fares", { method: "POST", ...json({}) });
  assert.equal(fares.response.status, 401);
  const transferPage = await request("/transfer/does-not-exist");
  assert.equal(transferPage.response.status, 404);
});

await test("payment notifications need a valid signature", async () => {
  const forged = await request("/api/payments/mock/complete", {
    method: "POST",
    ...json({ ref: "SBFORGED", amount: "1000", token: "bad", result: "success" }),
  });
  assert.ok([400, 404].includes(forged.response.status), `forged mock callback got ${forged.response.status}`);
  const ipn = await request("/api/payments/vnpay/ipn?vnp_TxnRef=SBFORGED&vnp_Amount=100&vnp_SecureHash=bad");
  assert.equal(ipn.response.status, 200);
  assert.doesNotMatch(ipn.body, /"RspCode":"00"/, "a forged IPN is never confirmed");
  const back = await request("/api/payments/return?ref=SBUNKNOWN");
  assert.equal(back.response.status, 303);
  assert.match(back.response.headers.get("location") ?? "", /\/account$/);
});

await test("bookings API rejects a missing session without guest opt-in", async () => {
  const { response, body } = await request("/api/bookings", {
    method: "POST",
    ...json(bookingBody()),
  });
  assert.equal(response.status, 401);
  assert.match(body, /unauthorized/);
});

await test("host properties API requires a session", async () => {
  const { response, body } = await request("/api/host-properties", {
    method: "POST",
    ...json({
      name: "Smoke Property",
      type: "hotel",
      address: "123 Test Street",
      city: "Đà Nẵng",
      rooms: [{ name: "Standard", price: 1000000, inventory: 2 }],
    }),
  });
  assert.equal(response.status, 401);
  assert.match(body, /unauthorized/);
});

await test("auth APIs reject cross-site origin", async () => {
  const { response } = await request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
    body: JSON.stringify({ email: "a@b.com", password: "whatever123" }),
  });
  assert.equal(response.status, 403);
});

await test("auth APIs accept the site's own origin (browsers always send it)", async () => {
  const { response, body } = await request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE },
    body: JSON.stringify({ email: "nobody@smartbook.test", password: "not-the-password" }),
  });
  assert.equal(response.status, 401, "a same-site browser request must reach the credential check");
  assert.match(body, /invalid_credentials/);
});

await test("register rejects weak password", async () => {
  const { response, body } = await request("/api/auth/register", {
    method: "POST",
    ...json({ fullName: "Smoke Tester", email: "smoke-weak@smartbook.test", phone: "0912345678", password: "short", consent: true }),
  });
  assert.equal(response.status, 400);
  assert.match(body, /weak_password/);
});

await test("register needs a valid phone number", async () => {
  const { response, body } = await request("/api/auth/register", {
    method: "POST",
    ...json({ fullName: "Smoke Tester", email: "smoke-phone@smartbook.test", phone: "abc", password: "long-enough-password", consent: true }),
  });
  assert.equal(response.status, 400);
  assert.match(body, /invalid_phone/);
});

await test("register needs the privacy consent", async () => {
  const { response, body } = await request("/api/auth/register", {
    method: "POST",
    ...json({ fullName: "Smoke Tester", email: "smoke-consent@smartbook.test", phone: "0912345678", password: "long-enough-password", consent: false }),
  });
  assert.equal(response.status, 400);
  assert.match(body, /consent_required/);
});

await test("login rejects wrong credentials", async () => {
  const { response, body } = await request("/api/auth/login", {
    method: "POST",
    ...json({ email: "nobody@smartbook.test", password: "not-the-password" }),
  });
  assert.equal(response.status, 401);
  assert.match(body, /invalid_credentials/);
});

await test("security headers are present", async () => {
  const { response } = await request("/");
  assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-powered-by"), null);
});

const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;
if (email && password) {
  let cookie = "";

  await test("authenticated login sets an HttpOnly session cookie", async () => {
    const { response } = await request("/api/auth/login", {
      method: "POST",
      ...json({ email, password }),
    });
    assert.equal(response.status, 200);
    const setCookie = response.headers.getSetCookie().find((item) => item.startsWith("smartbook_session="));
    assert.ok(setCookie, "session cookie missing");
    assert.match(setCookie, /HttpOnly/i);
    cookie = setCookie.split(";")[0];
  });

  await test("authenticated session reaches account", async () => {
    const { response, body } = await request("/account", { headers: { Cookie: cookie } });
    assert.equal(response.status, 200);
    assert.match(body, /Đặt phòng của tôi/);
  });

  await test("authenticated booking validation still returns 400", async () => {
    const { response, body } = await request("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(bookingBody({ checkIn: "2026-99-99", checkOut: "2026-10-10" })),
    });
    assert.equal(response.status, 400);
    assert.match(body, /invalid_dates/);
  });

  await test("cross-site logout leaves the session intact", async () => {
    const { response } = await request("/api/auth/logout", {
      method: "POST",
      headers: { Origin: "https://unrelated.invalid", Cookie: cookie },
      body: new URLSearchParams(),
    });
    assert.equal(response.status, 403);
    const me = await request("/api/auth/me", { headers: { Cookie: cookie } });
    assert.ok(JSON.parse(me.body).user);
  });

  await test("form logout stays on the public origin and revokes the session", async () => {
    const { response } = await request("/api/auth/logout", {
      method: "POST",
      headers: { Origin: new URL(BASE).origin, Cookie: cookie },
      body: new URLSearchParams(),
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/");
    assert.ok(response.headers.getSetCookie().some((item) => item.startsWith("smartbook_session=;")));
    const me = await request("/api/auth/me", { headers: { Cookie: cookie } });
    assert.equal(JSON.parse(me.body).user, null);
  });

  await test("repeated API logout returns no content", async () => {
    const { response } = await request("/api/auth/logout", {
      method: "POST",
      headers: { Cookie: cookie },
    });
    assert.equal(response.status, 204);
  });
}

console.log(`\n${passed} passed, ${failed} failed (base ${BASE})`);
if (failed > 0) process.exitCode = 1;
