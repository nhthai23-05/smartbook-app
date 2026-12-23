export const GUEST_COOKIE = "smartbook_checkout";
export const SESSION_COOKIE = "smartbook_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export type AppRole = "customer" | "host" | "admin" | "partner";

export type SessionUser = {
  id: string;
  email: string;
  fullName: string;
  role: AppRole;
};

export function roleHome(role: AppRole) {
  if (role === "admin") return "/admin";
  if (role === "host") return "/host";
  if (role === "partner") return "/partner";
  return "/account";
}

export function safeNextPath(value: string | string[] | undefined | null) {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (raw === "/login" || raw.startsWith("/login?") || raw.startsWith("/api/")) return "/";
  return raw.slice(0, 500);
}
