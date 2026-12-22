import "server-only";
import { SITE_URL } from "./site";

/**
 * How many reverse proxies sit in front of the app and append to X-Forwarded-For.
 * TRUSTED_PROXY_HOPS overrides it; on Railway there is one edge proxy; anywhere else none.
 */
function trustedProxyHops() {
  const configured = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "", 10);
  if (Number.isInteger(configured) && configured >= 0) return configured;
  return process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_PUBLIC_DOMAIN ? 1 : 0;
}

/**
 * Address of the client as seen by the outermost trusted proxy. A caller can put anything in
 * X-Forwarded-For, but each trusted proxy appends the address it received the request from, so only
 * the entry that many hops from the right is reliable. Without a trusted proxy the header is ignored
 * (otherwise anyone could pick their own rate-limit bucket).
 */
export function clientIpFromHeaders(headers: Headers) {
  const hops = trustedProxyHops();
  if (hops === 0) return "unknown";
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (chain.length === 0) return "unknown";
  return chain[Math.max(0, chain.length - hops)];
}

export function clientIp(request: Request) {
  return clientIpFromHeaders(request.headers);
}

/**
 * Cross-site form posts carry the attacker's Origin, so a state-changing request is accepted only
 * when its Origin is this site. Behind a proxy (Railway) the URL the app sees is an internal one,
 * so the public address reported by the proxy and NEXT_PUBLIC_SITE_URL count as this site too.
 */
export function originAllowed(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    const requested = new URL(request.url);
    const own = new Set<string>([requested.origin, new URL(SITE_URL).origin]);
    const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))?.split(",")[0]?.trim();
    if (host) {
      const proto =
        request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? requested.protocol.replace(":", "");
      own.add(`${proto}://${host}`);
    }
    return own.has(new URL(origin).origin);
  } catch {
    return false;
  }
}
