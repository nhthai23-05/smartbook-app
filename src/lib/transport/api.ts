import "server-only";
import { NextResponse } from "next/server";
import { getSessionUser } from "../auth-server";
import { BookingError } from "../booking";
import type { SessionUser } from "../auth-shared";
import { dbQuery } from "../db";
import { rateLimit } from "../rate-limit";
import { originAllowed } from "../request";
import { TransportError } from "./index";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Guarded =
  | { ok: true; user: SessionUser; partnerId: string | null }
  | { ok: false; response: NextResponse };

/** Origin, session, role and rate limit checks shared by the partner and admin routes. */
export async function guard(request: Request, role: "partner" | "admin" | "host" | "customer", key: string): Promise<Guarded> {
  if (!originAllowed(request)) {
    return { ok: false, response: NextResponse.json({ error: "invalid_origin" }, { status: 403 }) };
  }
  const user = await getSessionUser();
  if (!user) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  if (user.role !== role) return { ok: false, response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  const limit = await rateLimit(`${key}:${user.id}`, 120, 60 * 60 * 1000);
  if (!limit.allowed) {
    return {
      ok: false,
      response: NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }),
    };
  }
  let partnerId: string | null = null;
  if (role === "partner") {
    const rows = await dbQuery<{ partner_id: string | null }>("select partner_id from users where id = $1", [user.id]);
    partnerId = rows[0]?.partner_id ?? null;
    if (!partnerId) return { ok: false, response: NextResponse.json({ error: "no_partner" }, { status: 403 }) };
  }
  return { ok: true, user, partnerId };
}

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Runs the work and turns a TransportError into its JSON error response. */
export async function respond(label: string, work: () => Promise<unknown>, status = 200) {
  try {
    return NextResponse.json(await work(), { status });
  } catch (error) {
    if (error instanceof TransportError || error instanceof BookingError) {
      return NextResponse.json({ error: error.code, ...error.details }, { status: error.status });
    }
    console.error(`[api/${label}] failed:`, error);
    return NextResponse.json({ error: "request_failed" }, { status: 500 });
  }
}
