// Payment gateway boundary (report sections 4.1.1 and 4.2.1.9). Only the payment
// service talks to a gateway; everything else sees these types.

export type GatewayName = "vnpay" | "mock";

/** What a gateway tells us about one payment attempt, after its signature was checked. */
export type PaymentNotification = {
  txnRef: string;
  providerTxnId: string;
  amount: number;
  success: boolean;
  responseCode: string;
};

export type RefundRequest = {
  requestId: string;
  txnRef: string;
  providerTxnId: string;
  amount: number;
  totalAmount: number;
  paidAt: Date;
  /** When the payment was created (the gateway's vnp_CreateDate); VNPay matches a refund to it. */
  createdAt?: Date;
  reason: string;
  ip: string;
};

export type RefundResult = { ok: boolean; providerRef?: string; error?: string };

/** One transaction as the gateway reports it, for reconciliation (UC-14). */
export type GatewayTransaction = {
  kind: "PAYMENT" | "REFUND";
  /** Payment: the merchant transaction reference. Refund: the refund request id. */
  ref: string;
  amount: number;
  success: boolean;
  providerTxnId?: string;
};

export type TransactionQuery = {
  from: Date;
  to: Date;
  /** The payments SmartBook expects, for gateways that can only be asked one by one. */
  payments: { txnRef: string; paidAt: Date | null; createdAt?: Date | null }[];
};

export interface PaymentGateway {
  name: GatewayName;
  createPaymentUrl(input: {
    txnRef: string;
    amount: number;
    orderInfo: string;
    ip: string;
    expiresAt: Date;
    returnUrl: string;
    now?: Date;
  }): string;
  /** Checks the signature of a callback or return URL; null when it is not genuine. */
  verifyNotification(params: Record<string, string>): PaymentNotification | null;
  refund(request: RefundRequest): Promise<RefundResult>;
  /** The gateway's own record of transactions, used to reconcile a payout cycle. */
  listTransactions(query: TransactionQuery): Promise<GatewayTransaction[]>;
}

export class PaymentError extends Error {
  constructor(
    public code: string,
    public status: number,
    public details?: Record<string, unknown>,
  ) {
    super(code);
  }
}
