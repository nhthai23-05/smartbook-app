import { NextResponse } from "next/server";
import { dbQuery, hasDatabase } from "@/lib/db";
import { verifyPassword } from "@/lib/password";
import { createSession } from "@/lib/auth-server";
import type { AppRole } from "@/lib/auth-shared";
import { clientIp, originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

type LoginRow = {
  id: string;
  email: string;
  full_name: string;
  role: AppRole;
  password_hash: string | null;
};

export async function POST(request: Request) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  const ip = clientIp(request);
  const ipLimit = await rateLimit(`login-ip:${ip}`, 30, 15 * 60 * 1000);
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(ipLimit.retryAfter) } },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const email = (typeof body.email === "string" ? body.email : "").trim().toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    return NextResponse.json({ error: "missing_credentials" }, { status: 400 });
  }

  const emailLimit = await rateLimit(`login-email:${ip}:${email}`, 10, 15 * 60 * 1000);
  if (!emailLimit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(emailLimit.retryAfter) } },
    );
  }
  if (!hasDatabase()) {
    return NextResponse.json({ error: "database_unavailable" }, { status: 503 });
  }

  try {
    const rows = await dbQuery<LoginRow>(
      `select id, email, full_name, role, password_hash
       from users where lower(email) = $1 limit 1`,
      [email],
    );
    const user = rows[0];
    const valid = user ? await verifyPassword(password, user.password_hash) : false;
    if (!user || !valid) {
      return NextResponse.json({ error: "invalid_credentials" }, { status: 401 });
    }

    await createSession(user.id);
    return NextResponse.json(
      { user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role } },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[api/auth/login] failed:", error);
    return NextResponse.json({ error: "login_failed" }, { status: 500 });
  }
}
