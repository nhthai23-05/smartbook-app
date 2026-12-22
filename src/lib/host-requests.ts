import "server-only";
import { dbQuery, withTransaction } from "./db";
import { normalizePhone } from "./phone";

// Host accounts are created by the admin. A customer asks for it with the details below; the admin
// approves (the account becomes a HOST) or rejects with a reason the customer can read and act on.

export const PROPERTY_TYPES = ["Khách sạn", "Resort", "Căn hộ", "Homestay", "Biệt thự", "Nhà nghỉ"] as const;

export class HostRequestError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
  }
}

export type HostRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export type HostRequestView = {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  contactName: string;
  phone: string;
  businessName: string;
  taxCode: string | null;
  propertyName: string;
  propertyType: string;
  city: string;
  address: string;
  roomCount: number;
  website: string | null;
  message: string | null;
  status: HostRequestStatus;
  decisionNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
};

type Row = {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  contact_name: string;
  phone: string;
  business_name: string;
  tax_code: string | null;
  property_name: string;
  property_type: string;
  city: string;
  address: string;
  room_count: number;
  website: string | null;
  message: string | null;
  status: HostRequestStatus;
  decision_note: string | null;
  reviewed_at: Date | null;
  created_at: Date;
};

const SELECT = `select r.id, r.user_id, u.email, u.full_name, r.contact_name, r.phone, r.business_name,
                       r.tax_code, r.property_name, r.property_type, r.city, r.address, r.room_count,
                       r.website, r.message, r.status, r.decision_note, r.reviewed_at, r.created_at
                from host_requests r join users u on u.id = r.user_id`;

function toView(row: Row): HostRequestView {
  return {
    id: row.id,
    userId: row.user_id,
    userEmail: row.email,
    userName: row.full_name,
    contactName: row.contact_name,
    phone: row.phone,
    businessName: row.business_name,
    taxCode: row.tax_code,
    propertyName: row.property_name,
    propertyType: row.property_type,
    city: row.city,
    address: row.address,
    roomCount: row.room_count,
    website: row.website,
    message: row.message,
    status: row.status,
    decisionNote: row.decision_note,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** The customer's newest request, whatever its status. */
export async function getLatestHostRequest(userId: string) {
  const rows = await dbQuery<Row>(`${SELECT} where r.user_id = $1 order by r.created_at desc limit 1`, [userId]);
  return rows[0] ? toView(rows[0]) : null;
}

/** Requests for the admin queue: pending first, then the newest decisions. */
export async function listHostRequests(limit = 200) {
  const rows = await dbQuery<Row>(
    `${SELECT} order by (r.status = 'PENDING') desc, coalesce(r.reviewed_at, r.created_at) desc limit $1`,
    [limit],
  );
  return rows.map(toView);
}

export async function countPendingHostRequests() {
  const rows = await dbQuery<{ n: number }>("select count(*)::int as n from host_requests where status = 'PENDING'");
  return rows[0]?.n ?? 0;
}

function clean(value: unknown, min: number, max: number, code: string) {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (text.length < min || text.length > max) throw new HostRequestError(code, 400);
  return text;
}

function optional(value: unknown, max: number, code: string) {
  const text = typeof value === "string" ? value.replace(/[ \t]+/g, " ").trim() : "";
  if (!text) return null;
  if (text.length > max) throw new HostRequestError(code, 400);
  return text;
}

export async function createHostRequest(user: { id: string; role: string }, input: Record<string, unknown>) {
  if (user.role === "host") throw new HostRequestError("already_host", 409);
  if (user.role !== "customer") throw new HostRequestError("not_customer", 403);

  const contactName = clean(input.contactName, 2, 120, "invalid_contact_name");
  const phone = normalizePhone(typeof input.phone === "string" ? input.phone : "");
  if (!phone) throw new HostRequestError("invalid_phone", 400);
  const businessName = clean(input.businessName, 2, 160, "invalid_business_name");
  const taxCode = optional(input.taxCode, 20, "invalid_tax_code");
  if (taxCode && !/^\d{10}(-\d{3})?$/.test(taxCode)) throw new HostRequestError("invalid_tax_code", 400);
  const propertyName = clean(input.propertyName, 2, 160, "invalid_property_name");
  const propertyType = typeof input.propertyType === "string" ? input.propertyType : "";
  if (!(PROPERTY_TYPES as readonly string[]).includes(propertyType)) throw new HostRequestError("invalid_property_type", 400);
  const city = clean(input.city, 2, 80, "invalid_city");
  const address = clean(input.address, 5, 250, "invalid_address");
  const roomCount = Number(input.roomCount);
  if (!Number.isInteger(roomCount) || roomCount < 1 || roomCount > 1000) throw new HostRequestError("invalid_room_count", 400);
  const website = optional(input.website, 250, "invalid_website");
  if (website) {
    try {
      if (!/^https?:$/.test(new URL(website).protocol)) throw new Error("scheme");
    } catch {
      throw new HostRequestError("invalid_website", 400);
    }
  }
  const message = optional(input.message, 1000, "invalid_message");

  try {
    const rows = await dbQuery<{ id: string }>(
      `insert into host_requests
         (user_id, contact_name, phone, business_name, tax_code, property_name, property_type, city, address,
          room_count, website, message)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       returning id`,
      [user.id, contactName, phone, businessName, taxCode, propertyName, propertyType, city, address, roomCount, website, message],
    );
    return rows[0].id;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new HostRequestError("request_pending", 409);
    throw error;
  }
}

/** Admin decision: approve turns the account into a host, reject keeps the reason for the customer. */
export async function reviewHostRequest(adminId: string, requestId: string, decision: "approve" | "reject", note: string) {
  const reason = note.replace(/\s+/g, " ").trim();
  if (decision === "reject" && (reason.length < 5 || reason.length > 500)) {
    throw new HostRequestError("reason_required", 400);
  }
  if (reason.length > 500) throw new HostRequestError("note_too_long", 400);

  return withTransaction(async (client) => {
    const found = await client.query<{ user_id: string; status: HostRequestStatus }>(
      "select user_id, status from host_requests where id = $1 for update",
      [requestId],
    );
    const request = found.rows[0];
    if (!request) throw new HostRequestError("request_not_found", 404);
    if (request.status !== "PENDING") throw new HostRequestError("already_reviewed", 409);

    if (decision === "approve") {
      const user = await client.query<{ role: string }>("select role from users where id = $1 for update", [request.user_id]);
      if (user.rows[0]?.role !== "customer") throw new HostRequestError("user_not_customer", 409);
      await client.query("update users set role = 'host' where id = $1", [request.user_id]);
    }
    await client.query(
      `update host_requests
       set status = $2, reviewed_by = $3, reviewed_at = now(), decision_note = $4
       where id = $1`,
      [requestId, decision === "approve" ? "APPROVED" : "REJECTED", adminId, reason || null],
    );
    await client.query(
      `insert into admin_audit_log (actor_id, action, entity_type, entity_id, metadata)
       values ($1, $2, 'host_request', $3, $4::jsonb)`,
      [adminId, decision === "approve" ? "host_request_approved" : "host_request_rejected", requestId, JSON.stringify({ userId: request.user_id, note: reason || null })],
    );
    return { status: decision === "approve" ? ("APPROVED" as const) : ("REJECTED" as const) };
  });
}
