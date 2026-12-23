import "server-only";
import { randomUUID } from "node:crypto";
import { type ConfirmOutcome, BookingError, confirmBooking, sweepExpiredBookings } from "../booking";
import { GUEST_BOOKING_ACCESS } from "../booking-sql";
import { dbQuery, withTransaction } from "../db";
import { getHoldStore } from "../holds";
import { SITE_URL } from "../site";
import { processWaitlist } from "../frontdesk";
import { sweepTripDeadlines } from "../transport/trips";
import { getGateway } from "./index";
import { recordRefund } from "./refunds";
import { type PaymentNotification, PaymentError } from "./types";

/** A payment session stays open 15 minutes; the hold outlives it by 5 (NFR-03). */
export const PAYMENT_SESSION_SECONDS = 15 * 60;
export const HOLD_GRACE_SECONDS = 5 * 60;
const MAX_REFUND_ATTEMPTS = 8;

function holdStore() {
  try {
    return getHoldStore();
  } catch {
    throw new BookingError("hold_store_unavailable", 503);
  }
}

export type PaymentSession = {
  paymentId: string;
  txnRef: string;
  amount: number;
  provider: string;
  paymentUrl: string;
  expiresAt: string;
};

/**
 * UC-03: opens a payment session for a held booking. The price is the one locked when
 * the rooms were held, and the hold is extended to the session expiry plus five minutes
 * so a payment that completes on the last second still finds its rooms.
 */
export async function createPaymentSession(input: {
  bookingId: string;
  userId: string | null;
  guestHash?: string | null;
  ip: string;
}): Promise<PaymentSession> {
  const gateway = getGateway();
  const store = holdStore();
  const sessionEnds = new Date(Date.now() + PAYMENT_SESSION_SECONDS * 1000);

  const created = await withTransaction(async (client) => {
    const found = await client.query<{
      id: string;
      code: string;
      user_id: string | null;
      authorized: boolean;
      status: string;
      total: number;
      locked_price: number | null;
    }>(
      `select id, code, user_id, status, total, locked_price,
              (b.user_id = $2 or ${GUEST_BOOKING_ACCESS}) as authorized
       from bookings b where id = $1 for update`,
      [input.bookingId, input.userId, input.guestHash ?? null],
    );
    const booking = found.rows[0];
    if (!booking) throw new BookingError("booking_not_found", 404);
    if (!booking.authorized) throw new BookingError("forbidden", 403);
    if (booking.status !== "pending_payment") throw new PaymentError("not_payable", 409, { status: booking.status });

    const amount = booking.locked_price ?? booking.total;
    if (amount <= 0) throw new PaymentError("nothing_to_pay", 409);

    const holdEnds = new Date(sessionEnds.getTime() + HOLD_GRACE_SECONDS * 1000);
    const hasRooms = await client.query(
      `select 1 from booking_items where booking_id = $1 and item_type = 'ROOM' and status = 'PENDING' limit 1`,
      [input.bookingId],
    );
    if (hasRooms.rows[0]) {
      const extended = await store.extendTo(input.bookingId, holdEnds);
      if (!extended) throw new PaymentError("hold_expired", 409);
    } else {
      // Rides have no stock to hold; the booking's own deadline is what runs out.
      const live = await client.query<{ live: boolean }>(
        "select (expires_at is null or expires_at > now()) as live from bookings where id = $1",
        [input.bookingId],
      );
      if (!live.rows[0]?.live) throw new PaymentError("hold_expired", 409);
    }

    const txnRef = `SB${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`;
    const payment = await client.query<{ id: string }>(
      `insert into payments (booking_id, provider, txn_ref, amount, session_expires_at)
       values ($1, $2, $3, $4, $5) returning id`,
      [input.bookingId, gateway.name, txnRef, amount, sessionEnds],
    );
    await client.query(
      `update bookings set expires_at = $2 where id = $1`,
      [input.bookingId, holdEnds],
    );
    await client.query(
      `insert into booking_events (booking_id, event_type, actor_id, metadata)
       values ($1, 'payment_started', $2, $3::jsonb)`,
      [input.bookingId, booking.user_id, JSON.stringify({ txnRef, amount, provider: gateway.name })],
    );
    return { paymentId: payment.rows[0].id, txnRef, amount, code: booking.code };
  });

  const paymentUrl = gateway.createPaymentUrl({
    txnRef: created.txnRef,
    amount: created.amount,
    orderInfo: `Thanh toan dat phong ${created.code}`,
    ip: input.ip === "unknown" ? "127.0.0.1" : input.ip,
    expiresAt: sessionEnds,
    returnUrl: `${SITE_URL}/api/payments/return`,
    // The creation time can be rebuilt from session_expires_at, which a later refund needs.
    now: new Date(sessionEnds.getTime() - PAYMENT_SESSION_SECONDS * 1000),
  });

  return {
    paymentId: created.paymentId,
    txnRef: created.txnRef,
    amount: created.amount,
    provider: gateway.name,
    paymentUrl,
    expiresAt: sessionEnds.toISOString(),
  };
}

export type NotificationResult =
  | { status: "order_not_found" }
  | { status: "invalid_amount" }
  | { status: "failed" }
  | { status: "duplicate"; settlement: "applied" | "refunded" | null }
  | { status: "processed"; settlement: "applied" | "refunded"; outcome: ConfirmOutcome; refundId: string | null };

type PaymentRow = {
  id: string;
  booking_id: string;
  amount: number;
  status: string;
  provider_txn_id: string | null;
  settlement: "applied" | "refunded" | null;
};

/**
 * Handles one gateway notification (the IPN of UC-03). It is safe to call any number of
 * times with the same transaction: the payment row is claimed once, and the settlement of
 * the booking is repeated only while it has not finished (NFR-03).
 */
export async function handlePaymentNotification(notification: PaymentNotification): Promise<NotificationResult> {
  const claim = await withTransaction(async (client) => {
    const found = await client.query<PaymentRow>(
      `select id, booking_id, amount, status, provider_txn_id, settlement
       from payments where txn_ref = $1 for update`,
      [notification.txnRef],
    );
    const payment = found.rows[0];
    if (!payment) return { kind: "order_not_found" as const };
    if (payment.amount !== notification.amount) return { kind: "invalid_amount" as const };

    if (payment.status === "PENDING") {
      if (!notification.success) {
        await client.query(
          "update payments set status = 'FAILED', failure_code = $2 where id = $1",
          [payment.id, notification.responseCode],
        );
        await client.query(
          `insert into booking_events (booking_id, event_type, metadata)
           values ($1, 'payment_failed', $2::jsonb)`,
          [payment.booking_id, JSON.stringify({ txnRef: notification.txnRef, code: notification.responseCode })],
        );
        return { kind: "failed" as const };
      }
      try {
        await client.query("savepoint claim");
        await client.query(
          `update payments set status = 'SUCCESS', provider_txn_id = $2, paid_at = now()
           where id = $1`,
          [payment.id, notification.providerTxnId || null],
        );
      } catch (error) {
        if ((error as { code?: string }).code !== "23505") throw error;
        // Another payment already carries this gateway transaction number.
        await client.query("rollback to savepoint claim");
        return { kind: "duplicate" as const, payment };
      }
      await client.query(
        `insert into booking_events (booking_id, event_type, metadata)
         values ($1, 'payment_success', $2::jsonb)`,
        [payment.booking_id, JSON.stringify({ txnRef: notification.txnRef, amount: payment.amount })],
      );
      return { kind: "claimed" as const, payment };
    }

    // Already SUCCESS or FAILED: repeated callback. Settle again only if it never finished.
    return { kind: "duplicate" as const, payment };
  });

  if (claim.kind === "order_not_found") return { status: "order_not_found" };
  if (claim.kind === "invalid_amount") return { status: "invalid_amount" };
  if (claim.kind === "failed") return { status: "failed" };

  const { payment } = claim;
  if (claim.kind === "duplicate" && (payment.status !== "SUCCESS" || payment.settlement)) {
    return { status: "duplicate", settlement: payment.settlement };
  }

  const settled = await settlePayment(payment.id);
  if (claim.kind === "duplicate") return { status: "duplicate", settlement: settled.settlement };
  return { status: "processed", ...settled };
}

/**
 * Applies a successful payment to its booking. When the booking cannot be kept (its rooms
 * went to someone else, or it was cancelled), the payment is refunded in full instead.
 */
async function settlePayment(paymentId: string) {
  const paymentRows = await dbQuery<PaymentRow>(
    `select id, booking_id, amount, status, provider_txn_id, settlement
     from payments where id = $1`,
    [paymentId],
  );
  const payment = paymentRows[0];
  if (payment.settlement) {
    return { settlement: payment.settlement, outcome: "already_confirmed" as ConfirmOutcome, refundId: null };
  }

  const { outcome } = await confirmBooking(payment.booking_id);

  // Two successful payments for one booking: the first keeps the rooms, the rest go back.
  let keep = outcome === "confirmed" || outcome === "reconfirmed";
  if (outcome === "already_confirmed") keep = await bookingHasNoOtherPayment(payment.booking_id, payment.id);

  if (keep) {
    await dbQuery(
      "update payments set settlement = 'applied' where id = $1 and settlement is null",
      [payment.id],
    );
    return { settlement: "applied" as const, outcome, refundId: null };
  }

  const reason =
    outcome === "unfulfillable"
      ? "Phòng không còn trống khi thanh toán đến muộn"
      : outcome === "already_confirmed"
        ? "Thanh toán trùng cho cùng một đặt phòng"
        : "Đặt phòng không còn hiệu lực khi thanh toán hoàn tất";
  const refundId = await withTransaction(async (client) => {
    const locked = await client.query<{ settlement: string | null }>(
      "select settlement from payments where id = $1 for update",
      [payment.id],
    );
    if (locked.rows[0]?.settlement) return null;
    const id = await recordRefund(client, {
      paymentId: payment.id,
      bookingId: payment.booking_id,
      amount: payment.amount,
      kind: "unfulfillable",
      reason,
    });
    await client.query("update payments set settlement = 'refunded' where id = $1", [payment.id]);
    await client.query(
      `insert into booking_events (booking_id, event_type, metadata)
       values ($1, 'payment_refunded_in_full', $2::jsonb)`,
      [payment.booking_id, JSON.stringify({ reason, outcome })],
    );
    return id;
  });
  if (refundId) await executeRefund(refundId);
  return { settlement: "refunded" as const, outcome, refundId };
}

async function bookingHasNoOtherPayment(bookingId: string, exceptId: string) {
  // Already confirmed and no other successful payment: either an earlier run of this very
  // payment, or a booking confirmed before online payment existed. It keeps the payment.
  const rows = await dbQuery(
    "select 1 from payments where booking_id = $1 and id <> $2 and status = 'SUCCESS' limit 1",
    [bookingId, exceptId],
  );
  return rows.length === 0;
}

type RefundRow = {
  id: string;
  booking_id: string;
  payment_id: string;
  amount: number;
  reason: string;
  attempts: number;
  txn_ref: string;
  provider_txn_id: string | null;
  paid_at: Date | null;
  session_expires_at: Date;
  payment_amount: number;
  provider: string;
};

/**
 * Sends one refund to the gateway. A refund that fails stays FAILED and is picked up by
 * the retry job, so no cancellation is lost when the gateway is down (UC-04).
 */
export async function executeRefund(refundId: string): Promise<"SUCCESS" | "FAILED" | "SKIPPED"> {
  const claimed = await dbQuery<RefundRow>(
    `update refunds r
     set attempts = r.attempts + 1, updated_at = now()
     from payments p
     where r.id = $1 and p.id = r.payment_id
       and r.status in ('PENDING', 'FAILED')
       and (r.attempts = 0 or r.updated_at < now() - interval '20 seconds')
     returning r.id, r.booking_id, r.payment_id, r.amount, r.reason, r.attempts,
               p.txn_ref, p.provider_txn_id, p.paid_at, p.session_expires_at, p.amount as payment_amount, p.provider`,
    [refundId],
  );
  const refund = claimed[0];
  if (!refund) return "SKIPPED";

  let result: { ok: boolean; providerRef?: string; error?: string };
  try {
    const gateway = getGateway();
    result =
      gateway.name !== refund.provider
        ? { ok: false, error: `payment was made with ${refund.provider}` }
        : await gateway.refund({
            requestId: refund.id.replace(/-/g, ""),
            txnRef: refund.txn_ref,
            providerTxnId: refund.provider_txn_id ?? "",
            amount: refund.amount,
            totalAmount: refund.payment_amount,
            paidAt: refund.paid_at ?? new Date(),
            createdAt: new Date(new Date(refund.session_expires_at).getTime() - PAYMENT_SESSION_SECONDS * 1000),
            reason: refund.reason,
            ip: "127.0.0.1",
          });
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : "refund failed" };
  }

  if (result.ok) {
    await withTransaction(async (client) => {
      await client.query(
        "update refunds set status = 'SUCCESS', provider_ref = $2, last_error = null, updated_at = now() where id = $1",
        [refund.id, result.providerRef ?? null],
      );
      await client.query(
        `insert into booking_events (booking_id, event_type, metadata)
         values ($1, 'refund_success', $2::jsonb)`,
        [refund.booking_id, JSON.stringify({ refundId: refund.id, amount: refund.amount })],
      );
      await client.query(
        `insert into notification_outbox (booking_id, user_id, template, recipient, payload)
         select b.id, b.user_id, 'refund_issued', b.guest_email,
                jsonb_build_object('code', b.code, 'amount', $2::int, 'reason', $3::text)
         from bookings b where b.id = $1 and b.guest_email is not null`,
        [refund.booking_id, refund.amount, refund.reason],
      );
    });
    return "SUCCESS";
  }

  await dbQuery(
    "update refunds set status = 'FAILED', last_error = $2, updated_at = now() where id = $1",
    [refund.id, (result.error ?? "refund failed").slice(0, 500)],
  );
  return "FAILED";
}

/** Sends the refunds of a cancellation; call it after the cancellation has committed. */
export async function settleRefunds(refundIds: string[]) {
  for (const id of refundIds) {
    try {
      await executeRefund(id);
    } catch (error) {
      console.error("[refund] could not send", id, error);
    }
  }
}

/**
 * Background work for the hold timer: expire held bookings, settle successful payments
 * whose callback crashed half way, and retry refunds the gateway turned down (NFR-03).
 */
export async function runMaintenance() {
  const expired = await sweepExpiredBookings();
  // Trip requests that no partner answered in time (UC-07 alternative 3b).
  const noResponse = (await sweepTripDeadlines()).length;
  // Rooms that came free go to the guests waiting for them (UC-06 4b).
  const waitlist = await processWaitlist().catch((error) => {
    console.error("[frontdesk] waitlist failed", error);
    return { offered: 0, closed: 0 };
  });

  const unsettled = await dbQuery<{ id: string }>(
    `select id from payments
     where status = 'SUCCESS' and settlement is null and paid_at < now() - interval '30 seconds'
     order by paid_at limit 50`,
  );
  let settled = 0;
  for (const payment of unsettled) {
    try {
      await settlePayment(payment.id);
      settled += 1;
    } catch (error) {
      console.error("[payments] could not settle", payment.id, error);
    }
  }

  const open = await dbQuery<{ id: string }>(
    `select id from refunds
     where status in ('PENDING', 'FAILED') and attempts < $1
       and updated_at < now() - interval '20 seconds'
     order by created_at limit 50`,
    [MAX_REFUND_ATTEMPTS],
  );
  let refunded = 0;
  for (const refund of open) {
    if ((await executeRefund(refund.id)) === "SUCCESS") refunded += 1;
  }

  return { ...expired, noResponse, waitlistOffered: waitlist.offered, waitlistClosed: waitlist.closed, settled, refundsRetried: open.length, refunded };
}
