// Host accounts are granted by the admin: a customer cannot open the host area or list a property,
// asks for a host account with the details, the admin rejects (with a reason) or approves, and only
// then the account works as a host. Needs a running server (BASE_URL), DATABASE_URL and the demo
// admin (SMARTBOOK_DEMO_ADMIN_EMAIL/PASSWORD). Creates and deletes one throw-away customer.
import assert from "node:assert/strict";
import path from "node:path";
import dotenv from "dotenv";
import { Client } from "pg";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const adminEmail = process.env.SMARTBOOK_DEMO_ADMIN_EMAIL;
const adminPassword = process.env.SMARTBOOK_DEMO_ADMIN_PASSWORD;
const connectionString = process.env.DATABASE_URL;

if (!adminEmail || !adminPassword || !connectionString) {
  console.error("Cần admin demo credentials và DATABASE_URL.");
  process.exit(1);
}

const run = Date.now();
const testEmail = `host.request.${run}@smartbook.test`;
const testPassword = `Hr-${run}-Aa!`;
let userId = "";

const db = new Client({
  connectionString,
  ssl: connectionString.includes("sslmode=") ? undefined : { rejectUnauthorized: false },
});

const cookieOf = (response) =>
  (response.headers.getSetCookie().find((item) => item.startsWith("smartbook_session=")) ?? "").split(";")[0];

async function api(cookie, pathname, init = {}) {
  const response = await fetch(`${BASE}${pathname}`, {
    ...init,
    headers: { "Content-Type": "application/json", Cookie: cookie, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  return { response, data: await response.json().catch(() => ({})) };
}

const page = (cookie, pathname) =>
  fetch(`${BASE}${pathname}`, { headers: { Cookie: cookie }, redirect: "manual", signal: AbortSignal.timeout(30_000) });

const details = (over = {}) => ({
  contactName: "Nguyễn Văn Chủ",
  phone: "0912 345 678",
  businessName: "Công ty TNHH Biển Xanh",
  taxCode: "0123456789",
  propertyName: "Biển Xanh Homestay",
  propertyType: "Homestay",
  city: "Đà Nẵng",
  address: "12 Võ Nguyên Giáp, Sơn Trà",
  roomCount: 8,
  website: "https://bienxanh.example.com",
  message: "Chúng tôi đang bán phòng qua Facebook và Zalo.",
  ...over,
});

try {
  await db.connect();
  const adminLogin = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: adminEmail, password: adminPassword }),
  });
  assert.equal(adminLogin.status, 200, "admin login failed");
  const admin = cookieOf(adminLogin);

  const register = await fetch(`${BASE}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fullName: "Host Request User", email: testEmail, phone: "0912345678", password: testPassword, consent: true }),
  });
  assert.equal(register.status, 201, "test user registration failed");
  userId = (await register.json()).user.id;
  const customer = cookieOf(register);
  assert.ok(customer, "registration signs the customer in");

  // 1. A customer is not a host: no host area, no property listing.
  const area = await page(customer, "/host");
  assert.ok(area.status >= 300 && area.status < 400, `customer is redirected away from /host (${area.status})`);
  assert.match(area.headers.get("location") ?? "", /\/become-host/);
  const listing = await api(customer, "/api/host-properties", { method: "POST", body: JSON.stringify({ name: "X" }) });
  assert.equal(listing.response.status, 403);
  assert.equal(listing.data.error, "host_required");
  assert.equal((await page(customer, "/become-host")).status, 200, "the request page is open to customers");
  assert.equal((await page(customer, "/admin/host-requests")).status === 200, false, "customers cannot open the admin queue");
  console.log("PASS  a customer cannot open the host area or list a property");

  // 2. The request is validated, and one account has one open request.
  const badPhone = await api(customer, "/api/host-requests", { method: "POST", body: JSON.stringify(details({ phone: "123" })) });
  assert.deepEqual([badPhone.response.status, badPhone.data.error], [400, "invalid_phone"]);
  const badRooms = await api(customer, "/api/host-requests", { method: "POST", body: JSON.stringify(details({ roomCount: 0 })) });
  assert.deepEqual([badRooms.response.status, badRooms.data.error], [400, "invalid_room_count"]);
  const badTax = await api(customer, "/api/host-requests", { method: "POST", body: JSON.stringify(details({ taxCode: "12" })) });
  assert.deepEqual([badTax.response.status, badTax.data.error], [400, "invalid_tax_code"]);
  const sent = await api(customer, "/api/host-requests", { method: "POST", body: JSON.stringify(details()) });
  assert.equal(sent.response.status, 201, JSON.stringify(sent.data));
  const requestId = sent.data.request.id;
  const again = await api(customer, "/api/host-requests", { method: "POST", body: JSON.stringify(details()) });
  assert.deepEqual([again.response.status, again.data.error], [409, "request_pending"]);
  assert.match(await (await page(customer, "/become-host")).text(), /Đang chờ duyệt/);
  console.log("PASS  the request is validated and only one can be open");

  // 3. Only an admin decides.
  const byCustomer = await api(customer, `/api/admin/host-requests/${requestId}`, { method: "POST", body: JSON.stringify({ decision: "approve" }) });
  assert.equal(byCustomer.response.status, 403, "a customer cannot approve their own request");
  const noReason = await api(admin, `/api/admin/host-requests/${requestId}`, { method: "POST", body: JSON.stringify({ decision: "reject" }) });
  assert.deepEqual([noReason.response.status, noReason.data.error], [400, "reason_required"]);
  const rejected = await api(admin, `/api/admin/host-requests/${requestId}`, {
    method: "POST", body: JSON.stringify({ decision: "reject", note: "Thiếu ảnh giấy phép kinh doanh, vui lòng bổ sung." }),
  });
  assert.equal(rejected.response.status, 200, JSON.stringify(rejected.data));
  assert.equal((await db.query("select role from users where id = $1", [userId])).rows[0].role, "customer", "rejecting keeps the customer role");
  const reviewedTwice = await api(admin, `/api/admin/host-requests/${requestId}`, { method: "POST", body: JSON.stringify({ decision: "approve" }) });
  assert.deepEqual([reviewedTwice.response.status, reviewedTwice.data.error], [409, "already_reviewed"]);
  const rejectedPage = await (await page(customer, "/become-host")).text();
  assert.ok(rejectedPage.includes("Thiếu ảnh giấy phép kinh doanh"), "the customer reads the reason");
  console.log("PASS  only the admin decides, a rejection needs a reason the customer can read");

  // 4. The customer fixes it and asks again; approving makes the account a host.
  const second = await api(customer, "/api/host-requests", { method: "POST", body: JSON.stringify(details({ message: "Đã bổ sung giấy phép." })) });
  assert.equal(second.response.status, 201);
  const approved = await api(admin, `/api/admin/host-requests/${second.data.request.id}`, { method: "POST", body: JSON.stringify({ decision: "approve" }) });
  assert.equal(approved.response.status, 200, JSON.stringify(approved.data));
  assert.equal((await db.query("select role from users where id = $1", [userId])).rows[0].role, "host");
  const hostArea = await page(customer, "/host");
  assert.equal(hostArea.status, 200, "an approved host reaches the host area with the same session");
  const onboarding = await page(customer, "/host/onboarding");
  assert.equal(onboarding.status, 200);
  const listingNow = await api(customer, "/api/host-properties", { method: "POST", body: JSON.stringify({ name: "X" }) });
  assert.ok(![401, 403].includes(listingNow.response.status), `a host may list a property (got ${listingNow.response.status})`);
  const audit = await db.query("select action from admin_audit_log where entity_type = 'host_request' and entity_id = any($1) order by created_at", [[requestId, second.data.request.id]]);
  assert.deepEqual(audit.rows.map((row) => row.action), ["host_request_rejected", "host_request_approved"]);
  const hostAgain = await api(customer, "/api/host-requests", { method: "POST", body: JSON.stringify(details()) });
  assert.deepEqual([hostAgain.response.status, hostAgain.data.error], [403, "forbidden"]);
  console.log("PASS  approval turns the customer into a host, both decisions are audited");

  console.log("\nHost requests flow passed.");
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (userId) {
    await db.query("delete from host_requests where user_id = $1", [userId]).catch(() => {});
    await db.query("delete from admin_audit_log where entity_type = 'host_request' and metadata->>'userId' = $1", [userId]).catch(() => {});
    await db.query("delete from sessions where user_id = $1", [userId]).catch(() => {});
    await db.query("delete from users where id = $1", [userId]).catch(() => {});
  }
  await db.end().catch(() => {});
}
