"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const ERRORS: Record<string, string> = {
  reason_required: "Vui lòng nhập lý do từ chối (5–500 ký tự) để khách biết cần sửa gì.",
  already_reviewed: "Yêu cầu này đã được xử lý.",
  user_not_customer: "Tài khoản này không còn là khách hàng nên không thể cấp quyền host.",
  request_not_found: "Không tìm thấy yêu cầu.",
};

/** Approve a host request, or reject it with the reason the customer will read. */
export function AdminHostRequestActions({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(decision: "approve" | "reject") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/host-requests/${requestId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ decision, note }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(ERRORS[data.error ?? ""] ?? "Không xử lý được yêu cầu. Vui lòng thử lại.");
        return;
      }
      router.refresh();
    } catch {
      setError("Không kết nối được máy chủ. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 space-y-3">
      {rejecting ? (
        <label className="block">
          <span className="label">Lý do từ chối (khách sẽ đọc được) *</span>
          <textarea
            className="input min-h-20" value={note} maxLength={500}
            onChange={(event) => setNote(event.target.value)}
            data-testid="host-request-note"
          />
        </label>
      ) : null}
      {error ? <p role="alert" className="text-sm font-semibold text-coral-dark">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        {rejecting ? (
          <>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => decide("reject")} data-testid="host-request-confirm-reject">
              Xác nhận từ chối
            </button>
            <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => { setRejecting(false); setError(""); }}>
              Quay lại
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => decide("approve")} data-testid="host-request-approve">
              Duyệt và cấp quyền host
            </button>
            <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => setRejecting(true)} data-testid="host-request-reject">
              Từ chối
            </button>
          </>
        )}
      </div>
    </div>
  );
}
