"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { vnd } from "@/lib/format";

const ERRORS: Record<string, string> = {
  pending_full_cancellation_only: "Đơn chờ thanh toán chỉ có thể hủy toàn bộ.",
  already_cancelled: "Đặt phòng này đã được hủy.",
  cannot_cancel_after_checkin: "Không thể hủy sau ngày nhận phòng.",
  not_cancellable: "Trạng thái đặt phòng này không thể hủy.",
  item_not_cancellable: "Một mục bạn chọn không còn hủy được. Vui lòng tải lại trang.",
  forbidden: "Bạn không có quyền hủy đặt phòng này.",
  unauthorized: "Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.",
  rate_limited: "Bạn thao tác quá nhanh. Vui lòng thử lại sau.",
};

type Preview = {
  pendingPayment: boolean;
  items: { id: string; type: "ROOM" | "RIDE"; label: string; total: number; refund: number }[];
  refundTotal: number;
};

/**
 * UC-04: the customer sees what they would get back before confirming (step 3), can cancel the
 * whole booking or only some items, and nothing changes if they keep the booking (4a).
 */
export function CancelBookingButton({
  bookingId,
  code,
  rideOnly = false,
}: {
  bookingId: string;
  code: string;
  /** The booking holds a ride and no room. */
  rideOnly?: boolean;
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  async function open() {
    setLoading(true);
    setError("");
    setDone("");
    try {
      const response = await fetch(`/api/bookings/${bookingId}/cancel`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as { preview?: Preview; error?: string };
      if (!response.ok || !data.preview) {
        setError(ERRORS[data.error ?? ""] ?? "Không xem được số tiền hoàn. Vui lòng thử lại.");
        return;
      }
      setPreview(data.preview);
      setSelected(new Set(data.preview.items.map((item) => item.id)));
    } catch {
      setError("Không kết nối được máy chủ. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  }

  function close() {
    setPreview(null);
    setError("");
  }

  async function cancel() {
    if (!preview) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/bookings/${bookingId}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          reason: "Khách hủy từ trang tài khoản",
          itemIds: [...selected],
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(ERRORS[data.error ?? ""] ?? "Không thể hủy đặt phòng. Vui lòng thử lại.");
        return;
      }
      const refund = preview.items.filter((item) => selected.has(item.id)).reduce((sum, item) => sum + item.refund, 0);
      setDone(refund > 0 ? `Đã hủy. Hoàn lại ${vnd(refund)} về phương thức thanh toán.` : "Đã hủy.");
      setPreview(null);
      router.refresh();
    } catch {
      setError("Không kết nối được máy chủ. Vui lòng thử lại.");
    } finally {
      setPending(false);
    }
  }

  if (!preview) {
    return (
      <div>
        <button
          type="button"
          onClick={open}
          disabled={loading}
          data-testid="cancel-open"
          className="text-xs font-semibold text-coral-dark underline-offset-2 hover:underline disabled:opacity-60"
        >
          {loading ? "Đang tính số tiền hoàn..." : rideOnly ? "Hủy đặt xe" : "Hủy đặt phòng"}
        </button>
        {done ? (
          <p role="status" className="mt-1 text-xs font-semibold text-teal-dark">
            {done}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-1 text-xs font-semibold text-coral-dark">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const chosen = preview.items.filter((item) => selected.has(item.id));
  const refund = chosen.reduce((sum, item) => sum + item.refund, 0);
  const many = !preview.pendingPayment && preview.items.length > 1;

  return (
    <div className="rounded-xl border border-coral/20 bg-coral/5 p-3" data-testid="cancel-panel">
      <p className="text-xs font-semibold text-ink">{preview.pendingPayment ? "Hủy toàn bộ đơn" : "Hủy các mục đã chọn trong đơn"} {code}?</p>

      <ul className="mt-2 space-y-1.5">
        {preview.items.map((item) => (
          <li key={item.id} className="flex items-start justify-between gap-3 text-xs">
            <label className="flex items-start gap-2">
              {many ? (
                <input
                  type="checkbox"
                  checked={selected.has(item.id)}
                  onChange={(event) => {
                    const next = new Set(selected);
                    if (event.target.checked) next.add(item.id);
                    else next.delete(item.id);
                    setSelected(next);
                  }}
                  className="mt-0.5 h-3.5 w-3.5 accent-coral"
                />
              ) : null}
              <span>{item.label}</span>
            </label>
            <span className="shrink-0 text-muted">
              {preview.pendingPayment
                ? "chưa thanh toán"
                : item.refund > 0
                  ? `hoàn ${vnd(item.refund)}`
                  : "không hoàn tiền"}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-2 border-t border-coral/20 pt-2 text-xs" data-testid="cancel-refund">
        {preview.pendingPayment ? (
          <p className="font-semibold text-ink">Đơn chưa thanh toán chỉ có thể hủy toàn bộ, không mất phí.</p>
        ) : refund > 0 ? (
          <p className="font-bold text-ink">
            Số tiền được hoàn lại: <span className="text-teal-dark">{vnd(refund)}</span>
            <span className="block font-normal text-muted">Tiền được trả về phương thức bạn đã thanh toán.</span>
          </p>
        ) : (
          <p className="font-semibold text-ink">
            Không được hoàn tiền.
            <span className="block font-normal text-muted">
              Theo chính sách hủy, đã quá sát ngày nhận hoặc gói giá không hoàn tiền.
            </span>
          </p>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={cancel}
          disabled={pending || chosen.length === 0}
          data-testid="cancel-confirm"
          className="rounded-full bg-coral px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60"
        >
          {pending ? "Đang hủy..." : "Xác nhận hủy"}
        </button>
        <button
          type="button"
          onClick={close}
          disabled={pending}
          data-testid="cancel-keep"
          className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-ink ring-1 ring-line disabled:opacity-60"
        >
          Giữ booking
        </button>
      </div>
      {many && chosen.length === 0 ? (
        <p className="mt-1 text-xs text-muted">Chọn ít nhất một mục để hủy.</p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs font-semibold text-coral-dark">
          {error}
        </p>
      ) : null}
    </div>
  );
}
