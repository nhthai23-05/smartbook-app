"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { formatDateTime, vnd } from "@/lib/format";
import { type RideDraft, TransferPicker } from "./transfer-picker";

const ERROR_TEXT: Record<string, string> = {
  pickup_too_soon: "Giờ đón phải cách hiện tại ít nhất 3 giờ.",
  invalid_pickup_time: "Giờ đón chưa hợp lệ.",
  invalid_pickup_address: "Địa chỉ đón/trả phải từ 3 đến 200 ký tự.",
  no_vehicle_fits: "Loại xe đã chọn không chở được số khách hoặc hành lý này.",
  route_not_found: "Tuyến xe đã chọn không còn khả dụng. Vui lòng chọn lại.",
  rate_limited: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
  too_far_in_advance: "Chỉ có thể đặt trước tối đa 24 tháng.",
  database_unavailable: "Hệ thống đặt xe tạm thời không sẵn sàng.",
};

/** UC-05 on its own: a booking with only a ride item. */
export function TransferBookingForm({
  hotelId,
  hotelName,
  initialName = "",
  initialEmail = "",
}: {
  hotelId: string;
  hotelName: string;
  initialName?: string;
  initialEmail?: string;
}) {
  const router = useRouter();
  const [ride, setRide] = useState<RideDraft | null>(null);
  const [guestName, setGuestName] = useState(initialName);
  const [guestEmail, setGuestEmail] = useState(initialEmail);
  const [guestPhone, setGuestPhone] = useState("");
  const [error, setError] = useState("");
  const [terms, setTerms] = useState(false);
  const [termsError, setTermsError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ride) {
      setError("Vui lòng chọn giờ đón và loại xe.");
      return;
    }
    if (!guestName.trim() || !/^\S+@\S+\.\S+$/.test(guestEmail)) {
      setError("Vui lòng nhập họ tên và email hợp lệ.");
      return;
    }
    if (!terms) {
      setError("");
      setTermsError("Vui lòng đồng ý với Điều khoản sử dụng và chính sách hủy để tiếp tục.");
      document.querySelector<HTMLInputElement>('[data-testid="terms"]')?.focus();
      return;
    }
    setError("");
    setSubmitting(true);
    if (!idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
    try {
      const response = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey.current },
        credentials: "same-origin",
        body: JSON.stringify({
          hotelId,
          rides: [{
            routeFareId: ride.routeFareId,
            pickupTime: ride.pickupTime,
            passengers: ride.passengers,
            luggage: ride.luggage,
            landingTime: ride.landingTime,
            pickupAddress: ride.pickupAddress,
          }],
          guestName: guestName.trim(),
          guestEmail: guestEmail.trim(),
          guestPhone: guestPhone.trim(),
        }),
      });
      if (response.status === 401) {
        router.push(`/login?next=${encodeURIComponent(window.location.pathname)}`);
        return;
      }
      const data = (await response.json().catch(() => ({}))) as { booking?: { code?: string }; error?: string };
      if (!response.ok || !data.booking?.code) {
        setError(ERROR_TEXT[data.error ?? ""] ?? "Không thể đặt xe. Vui lòng thử lại.");
        return;
      }
      router.push(`/booking/confirmation?code=${encodeURIComponent(data.booking.code)}`);
    } catch {
      setError("Không kết nối được máy chủ. Kiểm tra mạng và thử lại.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <form onSubmit={submit} noValidate className="card p-5">
        <h2 className="font-display text-xl font-extrabold">Chọn chuyến xe</h2>
        <div className="mt-4">
          <TransferPicker hotelId={hotelId} defaultPassengers={2} onChange={setRide} />
        </div>

        <h2 className="mt-8 font-display text-xl font-extrabold">Thông tin khách</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label>
            <span className="label">Họ và tên *</span>
            <input className="input" data-testid="guest-name" value={guestName} onChange={(e) => setGuestName(e.target.value)} required />
          </label>
          <label>
            <span className="label">Email *</span>
            <input type="email" className="input" data-testid="guest-email" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} required />
          </label>
          <label>
            <span className="label">Số điện thoại liên hệ tài xế</span>
            <input className="input" data-testid="guest-phone" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="09xx xxx xxx" />
          </label>
        </div>

        <label className="mt-4 flex items-start gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={terms}
            onChange={(event) => {
              setTerms(event.target.checked);
              if (event.target.checked) setTermsError("");
            }}
            aria-invalid={termsError ? true : undefined}
            aria-describedby={termsError ? "terms-error" : undefined}
            className="mt-1 h-4 w-4 accent-teal"
            data-testid="terms"
          />
          <span>
            Tôi đồng ý với <Link href="/legal/terms" className="font-semibold text-teal-dark hover:underline">Điều khoản sử dụng</Link>{" "}
            và chính sách hủy: hoàn 100% trước giờ đón 48 giờ, 50% trước 24 giờ.
          </span>
        </label>
        {termsError ? (
          <p id="terms-error" role="alert" className="mt-1.5 text-sm font-semibold text-coral-dark">
            {termsError}
          </p>
        ) : null}
        {error ? <p className="mt-3 rounded-lg bg-coral/10 px-3 py-2 text-sm font-semibold text-coral-dark" role="alert">{error}</p> : null}
        <button type="submit" disabled={submitting} data-testid="transfer-submit" className="btn btn-primary mt-5 w-full disabled:opacity-60 sm:w-auto">
          {submitting ? "Đang tạo đặt xe..." : "Tiếp tục thanh toán"}
        </button>
      </form>

      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div className="card p-4">
          <p className="text-xs font-semibold text-muted">Xe đưa đón</p>
          <h3 className="mt-1 font-display text-lg font-extrabold">{hotelName}</h3>
          {ride ? (
            <div className="mt-3 rounded-xl bg-sand p-3 text-sm" data-testid="ride-summary">
              <p className="font-bold">{ride.vehicleType}</p>
              <p className="text-xs text-muted">{ride.origin} → {ride.destination}</p>
              <p className="text-xs text-muted">Đón lúc {formatDateTime(ride.pickupTime)}</p>
              <p className="text-xs text-muted">{ride.passengers} khách · {ride.luggage} hành lý</p>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted">Chọn giờ đón và loại xe để xem giá.</p>
          )}
          <div className="divider my-3" />
          <div className="flex justify-between text-base">
            <span className="font-bold">Tổng</span>
            <span className="font-extrabold text-teal-dark" data-testid="ride-total">{vnd(ride?.price ?? 0)}</span>
          </div>
          <p className="mt-3 text-[11px] text-muted">
            Thanh toán trực tuyến ở bước tiếp theo. Sau khi thanh toán, đối tác vận chuyển nhận chuyến và gửi thông tin tài xế cho bạn.
          </p>
        </div>
      </aside>
    </div>
  );
}
