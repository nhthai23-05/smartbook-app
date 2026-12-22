import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth-server";
import { ProfileError, deleteGuestProfile, getGuestProfile, saveGuestProfile } from "@/lib/guest-profile";
import { rateLimit } from "@/lib/rate-limit";
import { originAllowed } from "@/lib/request";

export const runtime = "nodejs";

async function authorize(request: Request, write: boolean) {
  if (write && !originAllowed(request)) return { response: NextResponse.json({ error: "invalid_origin" }, { status: 403 }) };
  const user = await getSessionUser();
  if (!user) return { response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const limit = await rateLimit(`profile:${user.id}`, 60, 60 * 60 * 1000);
  if (!limit.allowed) {
    return { response: NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(limit.retryAfter) } }) };
  }
  return { user };
}

function fail(error: unknown) {
  if (error instanceof ProfileError) return NextResponse.json({ error: error.code }, { status: error.status });
  console.error("[api/account/profile] failed:", error);
  return NextResponse.json({ error: "profile_failed" }, { status: 500 });
}

export async function GET(request: Request) {
  const auth = await authorize(request, false);
  if (!auth.user) return auth.response;
  try {
    return NextResponse.json({ profile: await getGuestProfile(auth.user.id) });
  } catch (error) {
    return fail(error);
  }
}

/** The guest agrees (consent: true) and the details are saved; consent must be explicit. */
export async function PUT(request: Request) {
  const auth = await authorize(request, true);
  if (!auth.user) return auth.response;
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (body.consent !== true) return NextResponse.json({ error: "consent_required" }, { status: 400 });
  try {
    return NextResponse.json({ profile: await saveGuestProfile(auth.user.id, body) });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request: Request) {
  const auth = await authorize(request, true);
  if (!auth.user) return auth.response;
  try {
    return NextResponse.json({ deleted: await deleteGuestProfile(auth.user.id) });
  } catch (error) {
    return fail(error);
  }
}
