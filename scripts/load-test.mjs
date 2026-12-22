// NFR-01 load test: concurrent visitors run read-only searches; the search page must answer in
// under 2 seconds at the 95th percentile with 50 concurrent users.
//
//   node scripts/load-test.mjs [baseUrl] [--users 50] [--seconds 30] [--limit-ms 2000]
//
// Only GET requests are sent (no accounts, no bookings), so it is safe against production data.
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? Number(args[index + 1]) : fallback;
};
const base = (args.find((arg) => /^https?:\/\//.test(arg)) ?? "http://localhost:3000").replace(/\/$/, "");
const users = flag("users", 50);
const seconds = flag("seconds", 30);
const limitMs = flag("limit-ms", 2000);
const thinkMs = flag("think-ms", 500);

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const destinations = ["da-nang", "ha-noi", "ho-chi-minh", "nha-trang", "da-lat", "phu-quoc", ""];
const sorts = ["", "price_asc", "price_desc", "rating"];

function searchUrl(userIndex, round) {
  const params = new URLSearchParams({
    checkin: day(10 + (round % 5)),
    checkout: day(12 + (round % 5)),
    adults: "2",
    rooms: "1",
  });
  const destination = destinations[(userIndex + round) % destinations.length];
  if (destination) params.set("destination", destination);
  const sort = sorts[(userIndex + round) % sorts.length];
  if (sort) params.set("sort", sort);
  return `${base}/search?${params}`;
}

const samples = { search: [], other: [] };
let errors = 0;
let requests = 0;

async function hit(kind, url) {
  const started = performance.now();
  try {
    const response = await fetch(url, { redirect: "follow" });
    await response.arrayBuffer();
    if (!response.ok) errors += 1;
  } catch {
    errors += 1;
  }
  samples[kind].push(performance.now() - started);
  requests += 1;
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

function summary(name, values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
  return `${name.padEnd(8)} n=${String(values.length).padStart(5)}  mean=${mean.toFixed(0)}ms  p50=${percentile(values, 50).toFixed(0)}ms  p95=${percentile(values, 95).toFixed(0)}ms  p99=${percentile(values, 99).toFixed(0)}ms  max=${Math.max(0, ...values).toFixed(0)}ms`;
}

async function visitor(index, deadline) {
  // Stagger the start so 50 visitors do not hit in the same millisecond.
  await new Promise((resolve) => setTimeout(resolve, (index * 600) / users));
  let round = 0;
  while (Date.now() < deadline) {
    await hit("search", searchUrl(index, round));
    await new Promise((resolve) => setTimeout(resolve, thinkMs * (0.5 + Math.random())));
    if (round % 4 === 3) await hit("other", `${base}/`);
    round += 1;
  }
}

console.log(`Load test: ${users} concurrent visitors for ${seconds}s against ${base}`);
// Warm-up so a cold start is not counted against the limit.
await hit("other", `${base}/api/health`);
await hit("other", searchUrl(0, 0));
samples.other.length = 0;
samples.search.length = 0;
requests = 0;
errors = 0;

const deadline = Date.now() + seconds * 1000;
const started = performance.now();
await Promise.all(Array.from({ length: users }, (_, index) => visitor(index, deadline)));
const elapsed = (performance.now() - started) / 1000;

console.log(summary("search", samples.search));
console.log(summary("home", samples.other));
console.log(`requests=${requests}  errors=${errors}  throughput=${(requests / elapsed).toFixed(1)} req/s`);

const p95 = percentile(samples.search, 95);
const passed = p95 < limitMs && errors === 0;
console.log(
  `${passed ? "PASS" : "FAIL"}  NFR-01: search p95 ${p95.toFixed(0)}ms (limit ${limitMs}ms), ${errors} errors, ${users} concurrent users`,
);
process.exit(passed ? 0 : 1);
