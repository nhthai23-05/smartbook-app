import "server-only";
import type { PoolClient } from "pg";
import { dbQuery, withTransaction } from "../db";
import { getGateway } from "../payments";
import type { GatewayTransaction } from "../payments";
import { PAYMENT_SESSION_SECONDS } from "../payments/service";
import { draftPayouts } from "./payouts";
import { FinanceError, cycleRange } from "./policy";

// UC-14 steps 1 to 4: compare the payments and refunds SmartBook recorded for a cycle with
// the gateway's own records, mark the ones that agree, flag the ones that do not, and draft
// the payout lines from what is left. A flagged transaction stays out of every payout until
// the admin resolves it.

export type ReconciliationResult = "MATCHED" | "AMOUNT_MISMATCH" | "STATUS_MISMATCH" | "MISSING_AT_GATEWAY" | "MISSING_LOCALLY";

export type LocalPayment = { id: string; bookingId: string; txnRef: string; amount: number };
export type LocalRefund = { id: string; bookingId: string; requestId: string; amount: number };
export type KnownLocal = Map<string, { status: string; reconciled: boolean }>;

export type MatchedItem = {
  kind: "PAYMENT" | "REFUND";
  ref: string;
  paymentId: string | null;
  refundId: string | null;
  bookingId: string | null;
  localAmount: number | null;
  gatewayAmount: number | null;
  result: ReconciliationResult;
};

/** Compares local and gateway records by reference, amount and status (C_PaymentController.match). */
export function matchTransactions(input: {
  payments: LocalPayment[];
  refunds: LocalRefund[];
  gateway: GatewayTransaction[];
  knownPayments: KnownLocal;
  knownRefunds: KnownLocal;
  /** Gateway-only records the admin already looked at in an earlier run of this cycle. */
  acknowledged: Set<string>;
}): MatchedItem[] {
  const byKey = new Map(input.gateway.map((tx) => [`${tx.kind}|${tx.ref}`, tx]));
  const used = new Set<string>();
  const items: MatchedItem[] = [];

  const compare = (
    kind: "PAYMENT" | "REFUND", ref: string, amount: number,
    ids: Pick<MatchedItem, "paymentId" | "refundId" | "bookingId">,
  ) => {
    const tx = byKey.get(`${kind}|${ref}`);
    used.add(`${kind}|${ref}`);
    let result: ReconciliationResult = "MATCHED";
    if (!tx) result = "MISSING_AT_GATEWAY";
    else if (!tx.success) result = "STATUS_MISMATCH";
    else if (tx.amount !== amount) result = "AMOUNT_MISMATCH";
    items.push({ kind, ref, ...ids, localAmount: amount, gatewayAmount: tx?.amount ?? null, result });
  };

  for (const payment of input.payments) {
    compare("PAYMENT", payment.txnRef, payment.amount, { paymentId: payment.id, refundId: null, bookingId: payment.bookingId });
  }
  for (const refund of input.refunds) {
    compare("REFUND", refund.requestId, refund.amount, { paymentId: null, refundId: refund.id, bookingId: refund.bookingId });
  }

  for (const tx of input.gateway) {
    const key = `${tx.kind}|${tx.ref}`;
    if (used.has(key) || !tx.success || input.acknowledged.has(key)) continue;
    const known = (tx.kind === "PAYMENT" ? input.knownPayments : input.knownRefunds).get(tx.ref);
    // Already recorded and settled by an earlier cycle.
    if (known?.status === "SUCCESS") continue;
    items.push({
      kind: tx.kind, ref: tx.ref, paymentId: null, refundId: null, bookingId: null,
      localAmount: null, gatewayAmount: tx.amount, result: "MISSING_LOCALLY",
    });
  }
  return items;
}

type Tx = Pick<PoolClient, "query">;

export async function reconcileCycle(input: { cycle: string; adminId: string; now?: number }) {
  const range = cycleRange(input.cycle);
  const now = input.now ?? Date.now();
  if (range.endsAt.getTime() > now) throw new FinanceError("cycle_not_ended", 409, { endsAt: range.endsAt.toISOString() });
  const end = range.endsAt;

  // What SmartBook has recorded and nobody has reconciled yet, as of the end of the cycle.
  const payments = await dbQuery<{ id: string; booking_id: string; txn_ref: string; amount: number; paid_at: Date; session_expires_at: Date }>(
    `select id, booking_id, txn_ref, amount, paid_at, session_expires_at from payments
     where status = 'SUCCESS' and not reconciled and paid_at < $1 order by paid_at`,
    [end],
  );
  const refunds = await dbQuery<{ id: string; booking_id: string; amount: number; updated_at: Date }>(
    `select id, booking_id, amount, updated_at from refunds
     where status = 'SUCCESS' and not reconciled and updated_at < $1 order by updated_at`,
    [end],
  );
  const requestId = (id: string) => id.replace(/-/g, "");

  const earliest = Math.min(
    range.startsAt.getTime(),
    ...payments.map((row) => new Date(row.paid_at).getTime()),
    ...refunds.map((row) => new Date(row.updated_at).getTime()),
  );
  const gateway = await getGateway().listTransactions({
    from: new Date(earliest - 86_400_000),
    to: end,
    payments: payments.map((row) => ({
      txnRef: row.txn_ref,
      paidAt: row.paid_at,
      // The payment session lasts 15 minutes, so its start is the expiry minus that.
      createdAt: new Date(new Date(row.session_expires_at).getTime() - PAYMENT_SESSION_SECONDS * 1000),
    })),
  });

  return withTransaction(async (client) => {
    // Running the cycle again replaces a batch nobody approved; its drafts and flags go with it.
    const old = await client.query<{ id: string }>(
      "select id from payout_batches where cycle = $1 and status in ('DRAFT', 'NEEDS_REVIEW') for update",
      [input.cycle],
    );
    const acknowledged = new Set<string>();
    if (old.rows[0]) {
      const kept = await client.query<{ kind: string; ref: string }>(
        "select kind, ref from reconciliation_items where batch_id = $1 and resolved and result = 'MISSING_LOCALLY'",
        [old.rows[0].id],
      );
      for (const row of kept.rows) acknowledged.add(`${row.kind}|${row.ref}`);
      await client.query("delete from payout_batches where id = $1", [old.rows[0].id]);
    }

    const known = async (table: "payments" | "refunds", column: string, refs: string[]): Promise<KnownLocal> => {
      if (!refs.length) return new Map();
      const rows = await client.query<{ ref: string; status: string; reconciled: boolean }>(
        `select ${column} as ref, status, reconciled from ${table} where ${column} = any($1::text[])`,
        [refs],
      );
      return new Map(rows.rows.map((row) => [row.ref, { status: row.status, reconciled: row.reconciled }]));
    };
    const knownPayments = await known("payments", "txn_ref", gateway.filter((tx) => tx.kind === "PAYMENT").map((tx) => tx.ref));
    const knownRefunds = await known("refunds", "replace(id::text, '-', '')", gateway.filter((tx) => tx.kind === "REFUND").map((tx) => tx.ref));

    const items = matchTransactions({
      payments: payments.map((row) => ({ id: row.id, bookingId: row.booking_id, txnRef: row.txn_ref, amount: row.amount })),
      refunds: refunds.map((row) => ({ id: row.id, bookingId: row.booking_id, requestId: requestId(row.id), amount: row.amount })),
      gateway, knownPayments, knownRefunds, acknowledged,
    });

    const batch = await client.query<{ id: string }>(
      "insert into payout_batches (cycle, created_by) values ($1, $2) returning id",
      [input.cycle, input.adminId],
    );
    const batchId = batch.rows[0].id;
    for (const item of items) {
      await client.query(
        `insert into reconciliation_items
          (batch_id, kind, ref, payment_id, refund_id, booking_id, local_amount, gateway_amount, result)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [batchId, item.kind, item.ref, item.paymentId, item.refundId, item.bookingId, item.localAmount, item.gatewayAmount, item.result],
      );
    }
    for (const key of acknowledged) {
      const [kind, ref] = key.split("|");
      await client.query(
        `insert into reconciliation_items (batch_id, kind, ref, result, resolved, note, gateway_amount)
         values ($1, $2, $3, 'MISSING_LOCALLY', true, 'Đã xem xét ở lần đối soát trước', null)`,
        [batchId, kind, ref],
      );
    }
    const matched = items.filter((item) => item.result === "MATCHED");
    const paymentIds = matched.map((item) => item.paymentId).filter((id): id is string => Boolean(id));
    const refundIds = matched.map((item) => item.refundId).filter((id): id is string => Boolean(id));
    if (paymentIds.length) {
      await client.query("update payments set reconciled = true, reconciled_at = now() where id = any($1::uuid[])", [paymentIds]);
    }
    if (refundIds.length) {
      await client.query("update refunds set reconciled = true, reconciled_at = now() where id = any($1::uuid[])", [refundIds]);
    }

    const lines = await draftPayouts(client, batchId, range);
    const summary = {
      payments: payments.length,
      refunds: refunds.length,
      matched: matched.length,
      discrepancies: items.length - matched.length,
      lines: lines.length,
      totalNet: lines.reduce((sum, line) => sum + line.net, 0),
      totalCommission: lines.reduce((sum, line) => sum + line.commission, 0),
    };
    await client.query("update payout_batches set summary = $2::jsonb where id = $1", [batchId, JSON.stringify(summary)]);
    await client.query(
      `insert into admin_audit_log (actor_id, action, entity_type, entity_id, metadata)
       values ($1, 'reconciliation_run', 'payout_batch', $2, $3::jsonb)`,
      [input.adminId, batchId, JSON.stringify({ cycle: input.cycle, ...summary })],
    );
    return { batchId, cycle: input.cycle, ...summary };
  });
}

/** UC-14 3a: the admin has looked at a flagged transaction; it may count again from the next run. */
export async function resolveDiscrepancy(input: { itemId: string; adminId: string; note: string }) {
  const note = input.note.trim();
  if (!note) throw new FinanceError("note_required", 400);
  return withTransaction(async (client: Tx) => {
    const found = await client.query<{ id: string; result: string; resolved: boolean; payment_id: string | null; refund_id: string | null; batch_id: string }>(
      "select id, result, resolved, payment_id, refund_id, batch_id from reconciliation_items where id = $1 for update",
      [input.itemId],
    );
    const item = found.rows[0];
    if (!item) throw new FinanceError("item_not_found", 404);
    if (item.result === "MATCHED" || item.resolved) throw new FinanceError("nothing_to_resolve", 409);
    await client.query(
      "update reconciliation_items set resolved = true, note = $2, resolved_by = $3, resolved_at = now() where id = $1",
      [item.id, note.slice(0, 500), input.adminId],
    );
    if (item.payment_id) await client.query("update payments set reconciled = true, reconciled_at = now() where id = $1", [item.payment_id]);
    if (item.refund_id) await client.query("update refunds set reconciled = true, reconciled_at = now() where id = $1", [item.refund_id]);
    await client.query(
      `insert into admin_audit_log (actor_id, action, entity_type, entity_id, metadata)
       values ($1, 'reconciliation_resolved', 'reconciliation_item', $2, $3::jsonb)`,
      [input.adminId, item.id, JSON.stringify({ result: item.result, note })],
    );
    return { id: item.id, needsNewRun: Boolean(item.payment_id || item.refund_id) };
  });
}
