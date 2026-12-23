import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "node:crypto";
import { dbQuery } from "./db";
import { clientIpFromHeaders } from "./request";
import {
  GUEST_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  type AppRole,
  type SessionUser,
} from "./auth-shared";

type UserRow = {
  id: string;
  email: string;
  full_name: string;
  role: AppRole;
};

function toUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
  };
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Guest checkout grants no account privileges. Never use an email or booking code as proof. */
export async function getGuestCheckoutHash() {
  const value = (await cookies()).get(GUEST_COOKIE)?.value;
  return value && /^[a-f0-9]{64}$/.test(value) ? tokenHash(value) : null;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const rows = await dbQuery<UserRow>(
    `select u.id, u.email, u.full_name, u.role
     from sessions s
     join users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now()
     limit 1`,
    [tokenHash(token)],
  );

  return rows[0] ? toUser(rows[0]) : null;
}

export const getCurrentUser = cache(async () => {
  try {
    return await getSessionUser();
  } catch (error) {
    console.error("[auth] failed to resolve session:", error);
    return null;
  }
});

export async function requireUser(nextPath = "/account") {
  const user = await getSessionUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }
  return user;
}

/**
 * The host area is for host accounts, which only an admin grants. A customer is sent to the page
 * where they can ask for one; an admin or partner is sent back to their own area.
 */
export async function requireHost(nextPath = "/host") {
  const user = await requireUser(nextPath);
  if (user.role === "host") return user;
  if (user.role === "admin") redirect("/admin");
  if (user.role === "partner") redirect("/partner");
  redirect("/become-host");
}

export async function requireRole(role: AppRole, nextPath = "/account") {
  const user = await requireUser(nextPath);
  if (user.role !== role) redirect("/forbidden");
  return user;
}

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const requestHeaders = await headers();
  const ip = clientIpFromHeaders(requestHeaders);

  await dbQuery("delete from sessions where expires_at <= now()");
  await dbQuery(
    `insert into sessions (user_id, token_hash, expires_at, user_agent, ip)
     values ($1, $2, now() + ($3 || ' seconds')::interval, $4, $5)`,
    [userId, tokenHash(token), String(SESSION_TTL_SECONDS), requestHeaders.get("user-agent"), ip],
  );

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });

  return token;
}

export async function destroySession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) {
    await dbQuery("delete from sessions where token_hash = $1", [tokenHash(token)]);
  }
  cookieStore.delete(SESSION_COOKIE);
  cookieStore.delete(GUEST_COOKIE);
}
