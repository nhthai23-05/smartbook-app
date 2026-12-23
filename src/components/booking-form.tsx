"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { Hotel, RoomType, SearchQuery } from "@/lib/types";
import { formatDate, formatDateTime, nightsBetween, vnd } from "@/lib/format";
import { type RideDraft, TransferPicker } from "./transfer-picker";

type Props = {
  hotel: Hotel;
  items: { room: RoomType; qty: number }[];
  query: SearchQuery;
  asGuest: boolean;
  initialName?: string;
  initialEmail?: string;
  initialPhone?: string;
  hasSavedProfile?: boolean;
};

const ERROR_TEXT: Record<string, string> = {
  invalid_dates: "Ngày nhận/trả phòng không hợp lệ.",
  past_check_in: "Ngày nhận phòng đã qua. Vui lòng chọn ngày khác.",
  guest_capacity_exceeded: "Số khách vượt quá sức chứa của hạng phòng đã chọn.",
  not_enough_rooms: "Hạng phòng này không còn đủ số lượng bạn chọn.",
  rate_limited: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
  room_not_found: "Hạng phòng không còn tồn tại.",
  not_available: "Hạng phòng đã hết cho khoảng ngày bạn chọn.",
  hold_store_unavailable: "Hệ thống giữ phòng tạm thời không sẵn sàng. Vui lòng thử lại sau ít phút.",
  invalid_occupancy: "Số phòng hoặc số khách chưa hợp lệ.",
  too_far_in_advance: "Chỉ có thể đặt trước tối đa 24 tháng.",
  idempotency_conflict: "Yêu cầu đặt phòng bị trùng. Vui lòng tải lại trang và thử lại.",
  database_unavailable: "Hệ thống đặt phòng tạm thời không sẵn sàng.",
  pickup_too_soon: "Giờ đón phải cách hiện tại ít nhất 3 giờ.",
  invalid_pickup_time: "Giờ đón chưa hợp lệ.",
  invalid_pickup_address: "Địa chỉ đón/trả phải từ 3 đến 200 ký tự.",
  no_vehicle_fits: "Loại xe đã chọn không chở được số khách hoặc hành lý này.",
  route_not_found: "Tuyến xe đã chọn không còn khả dụng. Vui lòng chọn lại.",
};

export function BookingForm({ hotel, items, query, asGuest, initialName = "", initialEmail = "", initialPhone = "", hasSavedProfile = false }: Props) {
  const router = useRouter();
  const nights = nightsBetween(query.checkin, query.checkout);
  const qty = items.reduce((sum, item) => sum + item.qty, 0);
  const roomTotal = items.reduce((sum, item) => sum + item.room.price * nights * item.qty, 0);
  const taxTotal = items.reduce(
    (sum, item) => sum + Math.round(item.room.price * nights * item.qty * item.room.taxRate),
    0,
  );
  const [wantRide, setWantRide] = useState(false);
  const [ride, setRide] = useState<RideDraft | null>(null);
  const rideTotal = wantRide && ride ? ride.price : 0;
  const total = roomTotal + taxTotal + rideTotal;
  const [guestName, setGuestName] = useState(initialName);
  const [guestEmail, setGuestEmail] = useState(initialEmail);
  const [guestPhone, setGuestPhone] = useState(initialPhone);
  const [saveProfile, setSaveProfile] = useState(hasSavedProfile);
  const [arrivalTime, setArrivalTime] = useState("14:00 - 15:00");
  const [requests, setRequests] = useState("");
  const [error, setError] = useState("");
  const [terms, setTerms] = useState(false);
  const [termsError, setTermsError] = useState("");
  const [suggest, setSuggest] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!guestName.trim()) {
      setError("Vui lòng nhập họ tên.");
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(guestEmail)) {
      setError("Email chưa hợp lệ.");
      return;
    }
    if (wantRide && !ride) {
      setError("Vui lòng chọn loại xe và giờ đón, hoặc bỏ chọn thêm xe đưa đón.");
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
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey.current,
        },
        credentials: "same-origin",
        body: JSON.stringify({
          hotelId: hotel.id,
          items: items.map((item) => ({ roomTypeId: item.room.id, quantity: item.qty })),
          checkIn: query.checkin,
          checkOut: query.checkout,
          guests: query.adults + query.children,
          guestName: guestName.trim(),
          guestEmail: guestEmail.trim(),
          guestPhone: guestPhone.trim(),
          asGuest,
          saveProfile: !asGuest && saveProfile,
          arrivalTime,
          requests: requests.trim(),
          rides: wantRide && ride
            ? [{
                routeFareId: ride.routeFareId,
                pickupTime: ride.pickupTime,
                passengers: ride.passengers,
                luggage: ride.luggage,
                landingTime: ride.landingTime,
                pickupAddress: ride.pickupAddress,
              }]
            : undefined,
        }),
      });

      if (response.status === 401 && asGuest) {
        setError("Phiên đặt phòng đã hết. Hãy bật cookie và tải lại trang để tiếp tục với tư cách khách.");
        return;
      }
      if (response.status === 401) {
        router.push(
          `/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`,
        );
        return;
      }

      const data = (await response.json().catch(() => ({}))) as {
        booking?: { code?: string };
        error?: string;
        date?: string;
        availableRooms?: number;
      };

      if (!response.ok || !data.booking?.code) {
        const message =
          data.error === "not_available" && data.date
            ? `Ngày ${formatDate(data.date)} chỉ còn ${data.availableRooms ?? 0} phòng. Vui lòng chọn ngày hoặc số phòng khác.`
            : (ERROR_TEXT[data.error ?? ""] ?? "Không thể hoàn tất đặt phòng. Vui lòng thử lại.");
        setError(message);
        // The booking page recomputes the stock and offers other dates and rooms (BR-03).
        if (data.error === "not_available" || data.error === "not_enough_rooms") setSuggest(true);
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
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <form onSubmit={submit} noValidate className="card p-5">
        <h2 className="font-display text-xl font-extrabold">Thông tin khách</h2>
        <p className="mt-1 text-sm text-muted">
          Thông tin được dùng để xác nhận đặt phòng và chuyển cho chỗ nghỉ. Khi bạn tiếp tục, tất
          cả phòng đã chọn được giữ cho bạn trong 10 phút; nếu một phòng không còn đủ thì không phòng nào bị giữ.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label>
            <span className="label">Họ và tên *</span>
            <input
              data-testid="guest-name"
              className="input"
              value={guestName}
              onChange={(event) => setGuestName(event.target.value)}
              placeholder="Nguyễn Minh Anh"
              required
            />
          </label>
          <label>
            <span className="label">Email *</span>
            <input
              type="email"
              data-testid="guest-email"
              className="input"
              value={guestEmail}
              onChange={(event) => setGuestEmail(event.target.value)}
              placeholder="ban@example.com"
              required
            />
          </label>
          <label>
            <span className="label">Số điện thoại</span>
            <input
              data-testid="guest-phone"
              className="input"
              value={guestPhone}
              onChange={(event) => setGuestPhone(event.target.value)}
              placeholder="09xx xxx xxx"
            />
          </label>
          <label>
            <span className="label">Giờ đến dự kiến</span>
            <select className="input" value={arrivalTime} onChange={(event) => setArrivalTime(event.target.value)}>
              <option>14:00 - 15:00</option>
              <option>15:00 - 16:00</option>
              <option>16:00 - 18:00</option>
              <option>18:00 - 20:00</option>
              <option>Sau 20:00</option>
            </select>
          </label>
        </div>

        {!asGuest && (
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox" data-testid="save-profile" className="mt-1 h-4 w-4 accent-teal"
              checked={saveProfile} onChange={(event) => setSaveProfile(event.target.checked)}
            />
            <span>
              Tôi đồng ý lưu họ tên, email và số điện thoại này cho lần đặt sau.
              <span className="block text-xs text-muted">Bạn có thể xóa bất cứ lúc nào trong trang Tài khoản.</span>
            </span>
          </label>
        )}

        <div className="mt-5 rounded-xl border border-line p-4">
          <label className="flex items-start gap-2 text-sm font-bold">
            <input
              type="checkbox" data-testid="add-transfer" className="mt-1 h-4 w-4 accent-teal"
              checked={wantRide} onChange={(event) => setWantRide(event.target.checked)}
            />
            <span>
              Thêm xe đưa đón sân bay / ga / bến xe
              <span className="block text-xs font-normal text-muted">
                Giá cố định, trả cùng đặt phòng; SmartBook đảm bảo chuyến xe.
              </span>
            </span>
          </label>
          {wantRide ? (
            <div className="mt-4">
              <TransferPicker
                hotelId={hotel.id}
                defaultPassengers={query.adults + query.children}
                suggestedArrival={query.checkin}
                stayEnd={query.checkout}
                checkInTime={hotel.policies.checkIn}
                checkOutTime={hotel.policies.checkOut}
                arrivalWindow={arrivalTime}
                onChange={setRide}
              />
            </div>
          ) : null}
        </div>

        <label className="mt-4 block">
          <span className="label">Yêu cầu đặc biệt</span>
          <textarea
            className="input min-h-24"
            value={requests}
            onChange={(event) => setRequests(event.target.value)}
            placeholder="Ví dụ: phòng tầng cao, giường phụ, đến muộn…"
          />
        </label>

        <label className="mt-4 flex items-start gap-2 text-sm text-muted">
          <input
            type="checkbox"
            data-testid="terms"
            checked={terms}
            onChange={(event) => {
              setTerms(event.target.checked);
              if (event.target.checked) setTermsError("");
            }}
            aria-invalid={termsError ? true : undefined}
            aria-describedby={termsError ? "terms-error" : undefined}
            className="mt-1 h-4 w-4 accent-teal"
          />
          <span>
            Tôi đồng ý với{" "}
            <Link href="/legal/terms" className="font-semibold text-teal-dark hover:underline">
              Điều khoản sử dụng
            </Link>{" "}
            và chính sách hủy của chỗ nghỉ.
          </span>
        </label>
        {termsError ? (
          <p id="terms-error" role="alert" className="mt-1.5 text-sm font-semibold text-coral-dark">
            {termsError}
          </p>
        ) : null}

        {error ? <p role="alert" className="mt-3 rounded-lg bg-coral/10 px-3 py-2 text-sm font-semibold text-coral-dark">{error}</p> : null}
        {suggest ? (
          <button type="button" className="btn btn-outline btn-sm mt-2" data-testid="see-alternatives" onClick={() => router.refresh()}>
            Xem ngày và hạng phòng thay thế
          </button>
        ) : null}

        <button
          type="submit"
          data-testid="booking-submit"
          disabled={submitting}
          className="btn btn-primary mt-5 w-full disabled:opacity-60 sm:w-auto"
        >
          {submitting ? "Đang giữ phòng..." : "Giữ phòng và tiếp tục"}
        </button>
      </form>

      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div className="card overflow-hidden">
          <div className="relative aspect-[4/3]">
            <Image
              src={hotel.images[1]?.url ?? hotel.images[0].url}
              alt={hotel.name}
              fill
              sizes="340px"
              className="object-cover"
            />
          </div>
          <div className="p-4">
            <p className="text-xs font-semibold text-muted">{hotel.destination.name}</p>
            <h3 className="mt-1 font-display text-lg font-extrabold">{hotel.name}</h3>
            <div className="mt-3 rounded-xl bg-sand p-3 text-sm">
              {items.map((item) => (
                <p key={item.room.id} className="font-bold">
                  {item.room.name}
                  <span className="font-semibold text-muted"> × {item.qty}</span>
                </p>
              ))}
              <p className="mt-1 text-xs text-muted">
                {formatDate(query.checkin)} → {formatDate(query.checkout)}
              </p>
              <p className="text-xs text-muted">
                {nights} đêm · {qty} phòng · {query.adults + query.children} khách
              </p>
              {wantRide && ride ? (
                <p className="mt-2 border-t border-line pt-2 text-xs" data-testid="ride-summary">
                  <span className="font-bold">{ride.vehicleType}</span> · {ride.origin} → {ride.destination}
                  <span className="block text-muted">Đón lúc {formatDateTime(ride.pickupTime)}</span>
                </p>
              ) : null}
            </div>
            <dl className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">Tiền phòng</dt>
                <dd className="font-semibold">{vnd(roomTotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">Thuế & phí</dt>
                <dd className="font-semibold">{vnd(taxTotal)}</dd>
              </div>
              {rideTotal > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-muted">Xe đưa đón</dt>
                  <dd className="font-semibold">{vnd(rideTotal)}</dd>
                </div>
              ) : null}
              <div className="divider" />
              <div className="flex justify-between text-base">
                <dt className="font-bold">Tổng</dt>
                <dd className="font-extrabold text-teal-dark">{vnd(total)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[11px] text-muted">
              Thanh toán trực tuyến ở bước tiếp theo. Giữ phòng 10 phút.
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}
