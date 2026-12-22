import path from "node:path";
import { spawnSync } from "node:child_process";
import dotenv from "dotenv";

dotenv.config({ path: path.join(process.cwd(), ".env.local") });
dotenv.config();

process.env.SMOKE_EMAIL = process.env.SMOKE_EMAIL ?? process.env.SMARTBOOK_DEMO_HOST_EMAIL;
process.env.SMOKE_PASSWORD = process.env.SMOKE_PASSWORD ?? process.env.SMARTBOOK_DEMO_HOST_PASSWORD;
process.env.BASE_URL = process.env.BASE_URL ?? "http://localhost:3001";

if (!process.env.SMOKE_EMAIL || !process.env.SMOKE_PASSWORD) {
  console.error("Thiếu tài khoản test (SMARTBOOK_DEMO_HOST_EMAIL/PASSWORD).");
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
    env: process.env,
    cwd: process.cwd(),
  });
  if (result.status !== 0) {
    console.error(`Release suite failed at ${suite}.`);
    process.exit(result.status ?? 1);
  }
}

console.log("\nAll release suites passed.");
