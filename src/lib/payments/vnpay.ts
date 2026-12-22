import { createHmac, timingSafeEqual } from "node:crypto";
import type { GatewayTransaction, PaymentGateway, PaymentNotification, RefundRequest, RefundResult, TransactionQuery } from "./types";

export type VnpayConfig = {
  tmnCode: string;
  hashSecret: string;
  /** Payment page, for example https://sandbox.vnpayment.vn/paymentv2/vpcpay.html */
  paymentUrl: string;
  /** Refund API, for example https://sandbox.vnpayment.vn/merchant_webapi/api/transaction */
  apiUrl: string;
  fetch?: typeof fetch;
};

const VN_OFFSET_MS = 7 * 3_600_000;

/** yyyyMMddHHmmss in Vietnam time (GMT+7), the format VNPay expects. */
export function vnpayDate(date: Date) {
  return new Date(date.getTime() + VN_OFFSET_MS).toISOString().replace(/\D/g, "").slice(0, 14);
}

function encode(value: string) {
  return encodeURIComponent(value).replace(/%20/g, "+");
}

/** Keys sorted, values URL-encoded: the exact string VNPay signs. */
export function signingString(params: Record<string, string>) {
  return Object.keys(params)
    .filter((key) => params[key] !== undefined && params[key] !== "")
    .sort()
    .map((key) => `${key}=${encode(params[key])}`)
    .join("&");
}

function hmac(secret: string, data: string) {
  return createHmac("sha512", secret).update(Buffer.from(data, "utf8")).digest("hex");
}

function sameHash(left: string, right: string) {
  const a = Buffer.from(left.toLowerCase());
  const b = Buffer.from(right.toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createVnpayGateway(config: VnpayConfig): PaymentGateway {
  const doFetch = config.fetch ?? fetch;

  return {
    name: "vnpay",

    createPaymentUrl({ txnRef, amount, orderInfo, ip, expiresAt, returnUrl, now = new Date() }) {
      const params: Record<string, string> = {
        vnp_Version: "2.1.0",
        vnp_Command: "pay",
        vnp_TmnCode: config.tmnCode,
        vnp_Amount: String(amount * 100),
        vnp_CreateDate: vnpayDate(now),
        vnp_CurrCode: "VND",
        // VNPay rejects a value that is not an IP address (for example "unknown" behind no proxy).
        vnp_IpAddr: /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : "127.0.0.1",
        vnp_Locale: "vn",
        vnp_OrderInfo: orderInfo,
        vnp_OrderType: "other",
        vnp_ReturnUrl: returnUrl,
        vnp_TxnRef: txnRef,
        vnp_ExpireDate: vnpayDate(expiresAt),
      };
      const query = signingString(params);
      return `${config.paymentUrl}?${query}&vnp_SecureHash=${hmac(config.hashSecret, query)}`;
    },

    verifyNotification(raw): PaymentNotification | null {
      const supplied = raw.vnp_SecureHash;
      if (!supplied) return null;
      const params: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw)) {
        if (key.startsWith("vnp_") && key !== "vnp_SecureHash" && key !== "vnp_SecureHashType") {
          params[key] = value;
        }
      }
      if (!sameHash(supplied, hmac(config.hashSecret, signingString(params)))) return null;

      const cents = Number(params.vnp_Amount);
      if (!params.vnp_TxnRef || !Number.isFinite(cents)) return null;
      const code = params.vnp_ResponseCode ?? "";
      const status = params.vnp_TransactionStatus ?? code;
      return {
        txnRef: params.vnp_TxnRef,
        providerTxnId: params.vnp_TransactionNo ?? "",
        amount: Math.round(cents / 100),
        success: code === "00" && status === "00",
        responseCode: code,
      };
    },

    async refund(request: RefundRequest): Promise<RefundResult> {
      const now = new Date();
      const full = request.amount >= request.totalAmount;
      const body: Record<string, string> = {
        vnp_RequestId: request.requestId.slice(0, 32),
        vnp_Version: "2.1.0",
        vnp_Command: "refund",
        vnp_TmnCode: config.tmnCode,
        vnp_TransactionType: full ? "02" : "03",
        vnp_TxnRef: request.txnRef,
        vnp_Amount: String(request.amount * 100),
        vnp_OrderInfo: request.reason.slice(0, 200),
        vnp_TransactionNo: request.providerTxnId,
        // The date VNPay recorded when the payment was created, not when it was paid.
        vnp_TransactionDate: vnpayDate(request.createdAt ?? request.paidAt),
        vnp_CreateBy: "SmartBook",
        vnp_CreateDate: vnpayDate(now),
        vnp_IpAddr: request.ip,
      };
      const data = [
        body.vnp_RequestId, body.vnp_Version, body.vnp_Command, body.vnp_TmnCode,
        body.vnp_TransactionType, body.vnp_TxnRef, body.vnp_Amount, body.vnp_TransactionNo,
        body.vnp_TransactionDate, body.vnp_CreateBy, body.vnp_CreateDate, body.vnp_IpAddr,
        body.vnp_OrderInfo,
      ].join("|");
      body.vnp_SecureHash = hmac(config.hashSecret, data);

      try {
        const response = await doFetch(config.apiUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15_000),
        });
        const result = (await response.json()) as Record<string, string>;
        if (response.ok && result.vnp_ResponseCode === "00") {
          return { ok: true, providerRef: result.vnp_TransactionNo || result.vnp_ResponseId };
        }
        return { ok: false, error: `vnpay ${result.vnp_ResponseCode ?? response.status}: ${result.vnp_Message ?? ""}` };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "refund request failed" };
      }
    },

    /**
     * The sandbox has no list endpoint, so each expected payment is asked for with the
     * querydr command. Refunds are not listed by VNPay; they are checked by the response
     * recorded when they were sent. Not yet tried against the real sandbox.
     */
    async listTransactions(query: TransactionQuery): Promise<GatewayTransaction[]> {
      const found: GatewayTransaction[] = [];
      for (const payment of query.payments) {
        const now = new Date();
        const body: Record<string, string> = {
          vnp_RequestId: `${payment.txnRef}${now.getTime()}`.slice(0, 32),
          vnp_Version: "2.1.0",
          vnp_Command: "querydr",
          vnp_TmnCode: config.tmnCode,
          vnp_TxnRef: payment.txnRef,
          vnp_OrderInfo: `Reconcile ${payment.txnRef}`.slice(0, 100),
          vnp_TransactionDate: vnpayDate(payment.createdAt ?? payment.paidAt ?? now),
          vnp_CreateDate: vnpayDate(now),
          vnp_IpAddr: "127.0.0.1",
        };
        const data = [
          body.vnp_RequestId, body.vnp_Version, body.vnp_Command, body.vnp_TmnCode, body.vnp_TxnRef,
          body.vnp_TransactionDate, body.vnp_CreateDate, body.vnp_IpAddr, body.vnp_OrderInfo,
        ].join("|");
        body.vnp_SecureHash = hmac(config.hashSecret, data);
        try {
          const response = await doFetch(config.apiUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15_000),
          });
          const result = (await response.json()) as Record<string, string>;
          if (response.ok && result.vnp_ResponseCode === "00" && result.vnp_Amount) {
            found.push({
              kind: "PAYMENT",
              ref: payment.txnRef,
              amount: Math.round(Number(result.vnp_Amount) / 100),
              success: result.vnp_TransactionStatus === "00",
              providerTxnId: result.vnp_TransactionNo,
            });
          }
        } catch {
          // A payment that cannot be asked for is reported as missing, which the admin reviews.
        }
      }
      return found;
    },
  };
}
