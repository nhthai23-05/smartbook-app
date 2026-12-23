import { NextResponse, type NextRequest } from "next/server";
import { GUEST_COOKIE, SESSION_COOKIE } from "@/lib/auth-shared";

const PROTECTED = ["/host", "/admin", "/partner", "/account"];
const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

function isProtected(pathname: string) {
  return PROTECTED.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export function proxy(request: NextRequest) {
  const incomingId = request.headers.get("x-request-id");
  const requestId = incomingId && REQUEST_ID.test(incomingId) ? incomingId : crypto.randomUUID();
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-request-id", requestId);

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (isProtected(request.nextUrl.pathname) && !token) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
    const response = NextResponse.redirect(loginUrl);
    response.headers.set("x-request-id", requestId);
    return response;
  }

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  // Establish a browser identity before the first hold, including retries after a lost response.
  const path = request.nextUrl.pathname;
  if (request.method === "GET" && path.startsWith("/booking/") && path !== "/booking/confirmation") {
    const previous = request.cookies.get(GUEST_COOKIE)?.value;
    // A session cookie may be stale. The page checks the actual account in PostgreSQL.
    const guest = previous && /^[a-f0-9]{64}$/.test(previous)
      ? previous
      : (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
    response.cookies.set(GUEST_COOKIE, guest, {
      httpOnly: true, secure: process.env.NODE_ENV === "production",
      sameSite: "lax", path: "/", maxAge: 86400,
    });
  }
  response.headers.set("x-request-id", requestId);
  return response;
}

export const config = {
  matcher: ["/((?!_next/|__nextjs|favicon.ico|images/).*)"],
};
