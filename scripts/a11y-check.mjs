import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const chromePath = "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe";
const port = 9335;
const userDataDir = "C:\\Users\\ADMIN\\.qoder\\tmp\\chrome-a11y-p6";
const widths = [
  { label: "mobile", width: 390, height: 844 },
  { label: "desktop", width: 1440, height: 1000 },
];
const paths = [
  "/",
  "/search?destination=da-nang&checkin=2028-02-10&checkout=2028-02-12",
  "/hotel/song-han-riverside-hotel-da-nang-0608?checkin=2028-02-10&checkout=2028-02-12",
  "/legal/privacy",
  "/legal/cookies",
  "/login",
  "/favorites",
  "/help",
];
const origin = process.env.BASE_URL ?? "http://localhost:3000";
const axeSource = readFileSync(
  path.join(process.cwd(), "node_modules", "axe-core", "axe.min.js"),
  "utf8",
);

const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ],
  { stdio: "ignore", detached: false },
);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getTarget() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json`);
      const targets = await response.json();
      const page = targets.find((target) => target.type === "page");
      if (page?.webSocketDebuggerUrl) return page;
    } catch {
      // Chrome is still starting.
    }
    await delay(250);
  }
  throw new Error("Chrome debugging target unavailable");
}

const target = await getTarget();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});

let nextId = 1;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (!message.id) return;
  const waiter = pending.get(message.id);
  if (!waiter) return;
  pending.delete(message.id);
  waiter.resolve(message.result);
});

function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`${method} timed out`));
      }
    }, 30_000);
  });
}

await send("Page.enable");
await send("Runtime.enable");

let totalViolations = 0;
for (const viewport of widths) {
  await send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: viewport.width < 768,
  });

  for (const pathname of paths) {
    await send("Page.navigate", { url: `${origin}${pathname}` });
    await delay(3500);
    await send("Runtime.evaluate", { expression: axeSource, returnByValue: false });
    const result = await send("Runtime.evaluate", {
      expression: `(async () => {
        const result = await axe.run(document, {
          resultTypes: ['violations'],
          runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa'] },
        });
        return JSON.stringify(result.violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          help: violation.help,
          nodes: violation.nodes.slice(0, 6).map((node) => ({
            target: node.target,
            html: node.html.slice(0, 180),
            summary: node.failureSummary,
          })),
        })));
      })()`,
      returnByValue: true,
      awaitPromise: true,
    });
    const violations = JSON.parse(result.result?.value ?? "[]");
    totalViolations += violations.length;
    console.log(`\n${viewport.label} ${pathname} — ${violations.length} violation(s)`);
    for (const violation of violations) {
      console.log(`  [${violation.impact}] ${violation.id}: ${violation.help}`);
      for (const node of violation.nodes) {
        console.log(`    ${JSON.stringify(node.target)} ${node.html.replace(/\s+/g, " ").slice(0, 140)}`);
      }
    }
  }
}

console.log(`\nTotal violation groups: ${totalViolations}`);
socket.close();
chrome.kill();
