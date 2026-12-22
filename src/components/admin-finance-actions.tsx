"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const ERRORS: Record<string, string> = {
  cycle_not_ended: "Chu kỳ này chưa kết thúc.",
  invalid_cycle: "Chu kỳ không hợp lệ.",
  note_required: "Cần nhập ghi chú.",
  nothing_to_pay: "Không còn khoản nào để chi trả.",
  batch_paid: "Đợt chi này đã được chi.",
  nothing_to_resolve: "Giao dịch này đã được xử lý.",
};

async function post(url: string, body: Record<string, unknown>) {
  const response = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string; batch?: { status?: string } };
  return { ok: response.ok, data };
}

/** UC-14: run reconciliation for a cycle, approve or hold the draft, resolve flagged transactions. */
export function AdminFinanceActions({
  cycle, label, batchId, batchStatus, kind, itemId,
}: { cycle?: string; label?: string; batchId?: string; batchStatus?: string; kind: "run" | "batch" | "item"; itemId?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function act(work: () => Promise<{ ok: boolean; data: { error?: string; batch?: { status?: string } } }>, done?: string) {
    setBusy(true);
    setMessage("");
    try {
      const result = await work();
      if (!result.ok) setMessage(ERRORS[result.data.error ?? ""] ?? "Không thực hiện được. Vui lòng thử lại.");
      else {
        if (result.data.batch?.status === "NEEDS_REVIEW") setMessage("Có dòng thay đổi sau khi lập nháp nên đợt chi chưa được chi. Hãy đối soát lại.");
        else if (done) setMessage(done);
        router.refresh();
      }
    } catch {
      setMessage("Không kết nối được máy chủ.");
    } finally {
      setBusy(false);
    }
  }

  if (kind === "run") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || !cycle} className="btn btn-primary btn-sm" data-testid="run-reconciliation"
          onClick={() => act(() => post("/api/admin/finance/reconcile", { cycle }), "Đã đối soát và lập bản nháp chi trả.")}>
          Đối soát {label ?? cycle}
        </button>
        {message ? <span role="status" className="text-xs font-semibold text-teal-dark" data-testid="finance-message">{message}</span> : null}
      </div>
    );
  }
  if (kind === "batch") {
    if (batchStatus === "PAID") return null;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} className="btn btn-primary btn-sm" data-testid="approve-batch"
          onClick={() => { if (window.confirm("Duyệt và chi trả cả đợt (chuyển khoản mô phỏng)?")) void act(() => post(`/api/admin/finance/batches/${batchId}`, { action: "approve" }), "Đã chi trả đợt này."); }}>
          Duyệt và chi trả
        </button>
        {batchStatus !== "NEEDS_REVIEW" ? (
          <button type="button" disabled={busy} className="btn btn-outline btn-sm" data-testid="review-batch"
            onClick={() => act(() => post(`/api/admin/finance/batches/${batchId}`, { action: "review" }), "Đã để lại để xem xét.")}>
            Để xem xét sau
          </button>
        ) : null}
        {message ? <span role="alert" className="text-xs font-semibold text-coral-dark" data-testid="finance-message">{message}</span> : null}
      </div>
    );
  }
  return (
    <div>
      <button type="button" disabled={busy} className="btn btn-outline btn-sm" data-testid="resolve-item"
        onClick={() => {
          const note = window.prompt("Ghi chú xử lý giao dịch này (ví dụ: đã đối chiếu sao kê ngân hàng)");
          if (note?.trim()) void act(() => post(`/api/admin/finance/discrepancies/${itemId}`, { note }), "Đã xử lý. Hãy đối soát lại chu kỳ để đưa vào chi trả.");
        }}>
        Đã xử lý
      </button>
      {message ? <p role="status" className="mt-1 text-[11px] text-muted" data-testid="finance-message">{message}</p> : null}
    </div>
  );
}
