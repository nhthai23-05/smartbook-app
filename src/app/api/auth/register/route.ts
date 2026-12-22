import { NextResponse } from "next/server";
import { dbQuery, hasDatabase } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { normalizePhone } from "@/lib/phone";
import { createSession } from "@/lib/auth-server";
import type { AppRole } from "@/lib/auth-shared";
import { clientIp, originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const EMAIL = /^\S+@\S+\.\S+$/;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  const ip = clientIp(request);
  const limit = await rateLimit(`register:${ip}`, 10, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const fullName = text(body.fullName);
  const email = text(body.email).toLowerCase();
  const password = text(body.password);
  const phone = normalizePhone(text(body.phone));

  if (fullName.length < 2 || fullName.length > 120) {
    return NextResponse.json({ error: "invalid_name" }, { status: 400 });
  }
  if (!EMAIL.test(email) || email.length > 254) {
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  }
  if (!phone) {
    return NextResponse.json({ error: "invalid_phone" }, { status: 400 });
  }
  if (password.length < 10 || password.length > 200) {
    return NextResponse.json({ error: "weak_password" }, { status: 400 });
  }
  // UC-01 1a: the customer agrees to the terms and the privacy policy when registering.
  if (body.consent !== true) {
    return NextResponse.json({ error: "consent_required" }, { status: 400 });
  }
  if (!hasDatabase()) {
    return NextResponse.json({ error: "database_unavailable" }, { status: 503 });
  }

  try {
    const existing = await dbQuery("select id from users where lower(email) = $1 limit 1", [email]);
    if (existing.length > 0) {
      return NextResponse.json({ error: "email_taken" }, { status: 409 });
    }

    const passwordHash = await hashPassword(password);
    const rows = await dbQuery<{
      id: string;
      email: string;
      full_name: string;
      role: AppRole;
    }>(
      `insert into users (email, full_name, role, phone, password_hash)
       values ($1, $2, 'customer', $3, $4)
       returning id, email, full_name, role`,
      [email, fullName, phone, passwordHash],
    );

    const user = rows[0];
    await createSession(user.id);
    return NextResponse.json(
      { user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role } },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "23505") {
      return NextResponse.json({ error: "email_taken" }, { status: 409 });
    }
    console.error("[api/auth/register] failed:", error);
    return NextResponse.json({ error: "register_failed" }, { status: 500 });
  }
}
