import Link from "next/link";
import type { ConfirmationBooking } from "@/lib/booking-confirmation";
import { formatDate, formatDateTime, statusLabel, statusTone, tripStatusLabel, vnd } from "@/lib/format";
import type { BookingStatus } from "@/lib/types";
import { BookingIncidents } from "./booking-incidents";
import { BookingPayment } from "./booking-payment";
import { BookingSteps } from "./booking-steps";
import { Icon } from "./icons";

const HEADINGS: Record<BookingStatus, string> = {
  pending_payment: "Hoàn tất đặt phòng",
  confirmed: "Đặt phòng thành công!",
  partially_cancelled: "Đặt phòng đã hủy một phần",
  cancelled: "Đặt phòng đã hủy",
  expired: "Đã hết thời gian giữ phòng",
  unfulfillable: "Không còn phòng cho đặt phòng này",
  completed: "Kỳ nghỉ đã hoàn tất",
};

// A booking with a ride and no room is an "đặt xe", not an "đặt phòng".
const RIDE_HEADINGS: Record<BookingStatus, string> = {
  pending_payment: "Hoàn tất đặt xe",
  confirmed: "Đặt xe thành công!",
  partially_cancelled: "Đặt xe đã hủy một phần",
  cancelled: "Đặt xe đã hủy",
  expired: "Đã hết thời gian giữ chuyến xe",
  unfulfillable: "Không còn xe cho đặt xe này",
  completed: "Chuyến xe đã hoàn tất",
};

export function BookingConfirmation({ booking }: { booking: ConfirmationBooking | null }) {
  if (!booking) {
    return (
      <div className="card mx-auto max-w-lg p-8 text-center">
        <h1 className="font-display text-2xl font-extrabold">Không tìm thấy đặt phòng</h1>
        <p className="mt-2 text-sm text-muted">
          Hãy dùng trình duyệt đã đặt phòng nếu bạn đặt với tư cách khách, hoặc đăng nhập vào tài khoản đã đặt.
        </p>
        <Link href="/account" className="btn btn-primary mt-5">Đặt phòng của tôi</Link>
      </div>
    );
  }

  const confirmed = booking.status === "confirmed";
  const rideOnly = booking.rooms === 0 && booking.rides.length > 0;
  return (
    <div className="mx-auto max-w-2xl">
      {confirmed ? <BookingSteps current={3} /> : null}
      {booking.status === "pending_payment" ? <BookingSteps current={2} /> : null}
      <div className="card overflow-hidden">
        <div className="bg-teal-dark p-8 text-white">
          <div className="grid h-12 w-12 place-items-center rounded-full bg-white/20">
            <Icon name={confirmed ? "check" : "calendar"} size={24} />
          </div>
          <h1 className="mt-4 font-display text-3xl font-extrabold">
            {rideOnly ? RIDE_HEADINGS[booking.status] : HEADINGS[booking.status]}
          </h1>
          <p className="mt-1 text-sm text-white/85">
            {rideOnly ? "Mã đặt xe" : "Mã đặt phòng"}: <span className="font-mono font-bold">{booking.code}</span>
          </p>
        </div>
        <div className="p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-extrabold">{booking.hotelName}</h2>
              <p className="mt-1 text-sm text-muted">{booking.roomName}</p>
            </div>
            <span className={`chip ${statusTone(booking.status)}`}>{statusLabel(booking.status)}</span>
          </div>

          <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
            {booking.rooms > 0 ? (
              <>
                <div>
                  <dt className="label">Nhận phòng</dt>
                  <dd className="font-semibold">{formatDate(booking.checkIn)}</dd>
                </div>
                <div>
                  <dt className="label">Trả phòng</dt>
                  <dd className="font-semibold">{formatDate(booking.checkOut)}</dd>
                </div>
                <div>
                  <dt className="label">Khách</dt>
                  <dd className="font-semibold">{booking.guests} khách · {booking.rooms} phòng</dd>
                </div>
                <div>
                  <dt className="label">Số đêm</dt>
                  <dd className="font-semibold">{booking.nights} đêm</dd>
                </div>
              </>
            ) : null}
            <div>
              <dt className="label">Khách đặt</dt>
              <dd className="font-semibold">{booking.guestName}</dd>
            </div>
            <div>
              <dt className="label">Email</dt>
              <dd className="font-semibold">{booking.guestEmail}</dd>
            </div>
          </dl>

          {booking.rides.length ? (
            <ul className="mt-5 space-y-3" data-testid="ride-list" aria-label="Xe đưa đón">
              {booking.rides.map((ride) => (
                <li key={ride.id} className="rounded-xl border border-line p-4 text-sm" data-testid="ride-item">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold">{ride.vehicleType} · {ride.route}</p>
                      <p className="mt-0.5 text-xs text-muted">
                        Đón lúc {formatDateTime(ride.pickupTime)} · {ride.passengers} khách · {ride.luggage} hành lý
                      </p>
                    </div>
                    <span className="shrink-0 font-bold">{vnd(ride.price)}</span>
                  </div>
                  <p className="mt-2 text-xs font-semibold text-teal-dark" data-testid="ride-status">
                    {ride.status === "CANCELLED" ? "Đã hủy" : tripStatusLabel(ride.tripStatus)}
                  </p>
                  {ride.driverName ? (
                    <p className="mt-1 text-xs" data-testid="ride-driver">
                      Tài xế {ride.driverName} · {ride.driverPhone} · Biển số {ride.plateNumber}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-5 flex items-center justify-between rounded-xl bg-sand p-4">
            <span className="font-bold">Tổng cộng</span>
            <span className="text-xl font-extrabold text-teal-dark">{vnd(booking.total)}</span>
          </div>

          {booking.status === "pending_payment" ? (
            <BookingPayment
              bookingId={booking.id}
              expiresAt={booking.expiresAt ?? null}
              paymentStatus={booking.paymentStatus}
              rideOnly={rideOnly}
            />
          ) : booking.refundAmount > 0 ? (
            <p className="mt-3 rounded-lg bg-teal/5 px-3 py-2 text-sm font-semibold text-teal-dark" data-testid="refund-note">
              Đã hoàn {vnd(booking.refundAmount)} về phương thức thanh toán của bạn. Thời gian ghi có tùy ngân hàng.
            </p>
          ) : booking.paymentStatus === "SUCCESS" ? (
            <p className="mt-3 text-xs text-muted">Đã thanh toán trực tuyến.</p>
          ) : null}

          {!booking.asGuest && booking.status !== "pending_payment" && booking.status !== "expired" ? (
            <BookingIncidents
              bookingId={booking.id}
              rides={booking.rides.map((ride) => ({
                id: ride.id,
                tripId: ride.tripId,
                label: `${ride.vehicleType} · ${ride.route}`,
                pickupPassed: ride.pickupPassed,
                tripStatus: ride.tripStatus,
              }))}
              rooms={booking.reportableRooms.map((room) => ({ id: room.id, name: room.name }))}
              incidents={booking.incidents}
            />
          ) : null}

          {booking.asGuest && (
            <p className="mt-4 text-sm text-muted">
              Bạn đặt với tư cách khách. Hãy lưu mã đặt phòng và đường dẫn này.
              Bạn có thể xem lại trong cùng trình duyệt trong 24 giờ kể từ khi đặt.
            </p>
          )}
          <div className="mt-6 flex flex-wrap gap-3">
            {booking.asGuest ? (
              <Link href="/" className="btn btn-primary">Về trang chủ</Link>
            ) : (
              <Link href="/account" className="btn btn-primary">Đặt phòng của tôi</Link>
            )}
            <Link href="/help" className="btn btn-outline">Trung tâm trợ giúp</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
