import path from "node:path";
import { spawnSync } from "node:child_process";
import dotenv from "dotenv";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

const env = process.env;
const guest = {
  SMOKE_EMAIL: env.SMARTBOOK_DEMO_CUSTOMER_EMAIL ?? env.SMOKE_EMAIL,
  SMOKE_PASSWORD: env.SMARTBOOK_DEMO_CUSTOMER_PASSWORD ?? env.SMOKE_PASSWORD,
};
const host = {
  SMOKE_EMAIL: env.SMARTBOOK_DEMO_HOST_EMAIL,
  SMOKE_PASSWORD: env.SMARTBOOK_DEMO_HOST_PASSWORD,
};
env.BASE_URL ??= "http://localhost:3001";
if (!guest.SMOKE_EMAIL || !guest.SMOKE_PASSWORD || !host.SMOKE_EMAIL || !host.SMOKE_PASSWORD ||
    guest.SMOKE_EMAIL === host.SMOKE_EMAIL) {
  console.error("Cần hai tài khoản riêng cho khách (SMARTBOOK_DEMO_CUSTOMER hoặc SMOKE) và host (SMARTBOOK_DEMO_HOST).");
  process.exit(1);
}

const suites = [
  "scripts/smoke.mjs",
  "scripts/test-booking-integrity.mjs",
  "scripts/test-booking-ui.mjs",
  "scripts/test-transfer-flow.mjs",
  "scripts/test-guarantee-flow.mjs",
  "scripts/test-finance-flow.mjs",
  "scripts/test-notifications-flow.mjs",
  "scripts/test-requirements-flow.mjs",
  "scripts/test-host-flow.mjs",
  "scripts/test-admin-flow.mjs",
  "scripts/test-host-requests-flow.mjs",
  "scripts/test-search-ui.mjs",
  "scripts/test-transfer-ui.mjs",
];

for (const suite of suites) {
  console.log(`\n=== ${suite} ===`);
  const result = spawnSync(process.execPath, [suite], {
    stdio: "inherit",
    env: { ...env, ...(suite === "scripts/test-host-flow.mjs" ? host : guest) },
    cwd: process.cwd(),
  });
  if (result.status !== 0) {
    console.error(`Release suite failed at ${suite}.`);
    process.exit(result.status ?? 1);
  }
}

console.log("\nAll release suites passed.");
