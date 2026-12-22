import { NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";
import { getSessionUser } from "@/lib/auth-server";
import { originAllowed } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = new Set(["customer", "host", "admin"]);

class RoleError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!originAllowed(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const admin = await getSessionUser();
  if (!admin) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (admin.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const limit = await rateLimit(`admin-role:${admin.id}`, 60, 60 * 60 * 1000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: "invalid_user_id" }, { status: 400 });
  if (id === admin.id) return NextResponse.json({ error: "self_role_change" }, { status: 409 });

  let role = "";
  try {
    const body = (await request.json()) as Record<string, unknown>;
    role = typeof body.role === "string" ? body.role : "";
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!ROLES.has(role)) return NextResponse.json({ error: "invalid_role" }, { status: 400 });

  try {
    const result = await withTransaction(async (client) => {
      const rows = await client.query<{ role: string }>(
        "select role from users where id = $1 for update",
        [id],
      );
      const target = rows.rows[0];
      if (!target) throw new RoleError("user_not_found", 404);
      if (target.role === role) return { role, changed: false };

      if (target.role === "admin" && role !== "admin") {
        const admins = await client.query<{ count: number }>(
          "select count(*)::int as count from users where role = 'admin'",
        );
        if ((admins.rows[0]?.count ?? 0) <= 1) {
          throw new RoleError("last_admin", 409);
        }
      }

      // Leaving the partner role also detaches the account from its transport company.
      await client.query("update users set role = $2, partner_id = null where id = $1", [id, role]);
      await client.query("delete from sessions where user_id = $1", [id]);
      await client.query(
        `insert into admin_audit_log (actor_id, action, entity_type, entity_id, metadata)
         values ($1, 'user_role_changed', 'user', $2, $3::jsonb)`,
        [admin.id, id, JSON.stringify({ from: target.role, to: role })],
      );

      return { role, changed: true };
    });

    return NextResponse.json({ user: { id, role: result.role, changed: result.changed } });
  } catch (error) {
    if (error instanceof RoleError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    console.error("[api/admin/users/:id/role] failed:", error);
    return NextResponse.json({ error: "role_update_failed" }, { status: 500 });
  }
}
