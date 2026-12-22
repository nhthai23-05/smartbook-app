import Link from "next/link";
import { requireUser } from "@/lib/auth-server";
import { getBookingsForUser } from "@/lib/db";
import { formatDate, statusLabel, statusTone, todayISO, vnd } from "@/lib/format";
import { Icon, type IconName } from "@/components/icons";
import { CancelBookingButton } from "@/components/cancel-booking-button";
import { GuestProfileForm } from "@/components/guest-profile-form";
import { ReviewForm } from "@/components/review-form";
import { getGuestProfile } from "@/lib/guest-profile";

export const metadata = { title: "Tài khoản của tôi" };

const ROLE_LABEL = {
  customer: "Khách",
  host: "Chủ chỗ nghỉ",
  admin: "Quản trị viên",
  partner: "Đối tác vận chuyển",
} as const;

export default async function AccountPage() {
  const user = await requireUser("/account");
  const [bookings, profile] = await Promise.all([getBookingsForUser(user.id), getGuestProfile(user.id).catch(() => null)]);
  const today = todayISO();
  const upcoming = bookings.filter(
    (booking) =>
      booking.checkIn >= today &&
      !["cancelled", "expired", "unfulfillable"].includes(booking.status),
  );
  const spent = bookings.reduce((sum, booking) => sum + booking.netPaid, 0);

  return (
    <div className="container-page py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-dark">Tài khoản</p>
          <h1 className="mt-1 font-display text-3xl font-extrabold">Xin chào, {user.fullName}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <span>{user.email}</span>
            <span className="chip">{ROLE_LABEL[user.role]}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/favorites" className="btn btn-outline btn-sm inline-flex items-center gap-1.5">
            <Icon name="heart" size={14} />
            Đã lưu
          </Link>
          {user.role === "admin" ? (
            <Link href="/admin" className="btn btn-outline btn-sm inline-flex items-center gap-1.5">
              <Icon name="shield" size={14} />
              Admin
            </Link>
          ) : null}
          {user.role !== "admin" ? (
            <Link href="/host" className="btn btn-outline btn-sm inline-flex items-center gap-1.5">
              <Icon name="building" size={14} />
              Kênh chủ nghỉ
            </Link>
          ) : null}
          <form action="/api/auth/logout" method="post">
            <button type="submit" className="btn btn-outline btn-sm">
              Đăng xuất
            </button>
          </form>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        {(
          [
            ["Tổng đặt phòng", String(bookings.length), "calendarCheck"],
            ["Sắp tới", String(upcoming.length), "clock"],
            ["Đã chi", vnd(spent), "creditCard"],
          ] satisfies [string, string, IconName][]
        ).map(([label, value, icon]) => (
          <div key={label} className="card flex items-center justify-between gap-3 p-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-muted">{label}</p>
              <p className="mt-1 text-xl font-extrabold">{value}</p>
            </div>
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-teal/10 text-teal-dark">
              <Icon name={icon} size={18} />
            </span>
          </div>
        ))}
      </div>

      <section className="mt-8" aria-label="Thông tin khách đã lưu">
        <h2 className="font-display text-2xl font-extrabold">Thông tin khách đã lưu</h2>
        <p className="mt-1 text-sm text-muted">Chỉ được lưu khi bạn đồng ý, và được dùng để điền sẵn khi đặt phòng.</p>
        <GuestProfileForm profile={profile} fallbackName={user.fullName} fallbackEmail={user.email} />
      </section>

      <section className="mt-8">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-extrabold">Đặt phòng của tôi</h2>
            <p className="mt-1 text-sm text-muted">Tối đa 100 đặt phòng gần nhất.</p>
          </div>
          <Link href="/search" className="btn btn-primary btn-sm">
            Tìm chuyến mới
          </Link>
        </div>

        {bookings.length === 0 ? (
          <div className="card mt-4 p-10 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-sand text-teal-dark">
              <Icon name="calendarCheck" size={22} />
            </span>
            <h3 className="mt-3 font-display text-xl font-extrabold">Chưa có đặt phòng nào</h3>
            <p className="mt-2 text-sm text-muted">
              Tìm một chỗ nghỉ phù hợp và hoàn tất đặt phòng đầu tiên của bạn.
            </p>
            <Link href="/search" className="btn btn-primary mt-5">
              Khám phá chỗ nghỉ
            </Link>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {bookings.map((booking) => (
              <article key={booking.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`chip ${statusTone(booking.status)}`}>
                        {statusLabel(booking.status)}
                      </span>
                      <span className="font-mono text-[11px] font-bold text-muted">{booking.code}</span>
                    </div>
                    <h3 className="mt-2 font-display text-lg font-extrabold">
                      <Link href={`/hotel/${booking.hotelSlug}`} className="hover:text-teal-dark">
                        {booking.hotelName}
                      </Link>
                    </h3>
                    <p className="mt-0.5 text-sm text-muted">
                      {booking.rooms === 0
                        ? `${booking.roomName} · ${booking.guests} khách`
                        : `${booking.roomName} · ${booking.rooms} phòng · ${booking.guests} khách`}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-extrabold text-teal-dark">{vnd(booking.total)}</p>
                    <p className="text-[11px] text-muted">Đã gồm thuế & phí</p>
                  </div>
                </div>
                {booking.rooms === 0 ? (
                  <dl className="mt-4 grid gap-2 border-t border-line pt-3 text-sm">
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">Ngày đón</dt>
                      <dd className="mt-0.5 font-semibold">{formatDate(booking.checkIn)}</dd>
                    </div>
                  </dl>
                ) : (
                  <dl className="mt-4 grid gap-2 border-t border-line pt-3 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">Nhận phòng</dt>
                      <dd className="mt-0.5 font-semibold">{formatDate(booking.checkIn)}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">Trả phòng</dt>
                      <dd className="mt-0.5 font-semibold">{formatDate(booking.checkOut)}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">Số đêm</dt>
                      <dd className="mt-0.5 font-semibold">{booking.nights} đêm</dd>
                    </div>
                  </dl>
                )}

                {booking.status === "pending_payment" ? (
                  <p className="mt-3 text-xs text-muted">
                    {booking.rooms === 0 ? "Đang giữ chuyến xe cho bạn." : "Đang giữ phòng cho bạn."}{" "}
                    <Link
                      href={`/booking/confirmation?code=${encodeURIComponent(booking.code)}`}
                      className="font-semibold text-teal-dark hover:underline"
                    >
                      {booking.rooms === 0 ? "Hoàn tất đặt xe" : "Hoàn tất đặt phòng"}
                    </Link>
                  </p>
                ) : null}

                {booking.status === "expired" || booking.status === "unfulfillable" ? (
                  <p className="mt-3 text-xs text-muted">
                    {booking.status === "expired"
                      ? booking.rooms === 0
                        ? "Chuyến xe đã được trả lại do hết thời gian giữ chỗ."
                        : "Phòng đã được trả lại do hết thời gian giữ chỗ."
                      : booking.rooms === 0
                        ? "Rất tiếc, xe không còn nên đặt xe này không thực hiện được."
                        : "Rất tiếc, phòng không còn trống nên đặt phòng này không thực hiện được."}
                  </p>
                ) : null}

                {booking.status === "cancelled" || booking.status === "partially_cancelled" ? (
                  <p className="mt-3 text-xs text-muted">
                    {booking.status === "partially_cancelled" ? "Đã hủy một phần" : "Đã hủy"}{booking.cancelledAt ? ` lúc ${new Date(booking.cancelledAt).toLocaleString("vi-VN")}` : ""}.
                    {booking.refundTotal ? ` Hoàn dự kiến: ${vnd(booking.refundTotal)}.` : ""}
                  </p>
                ) : null}

                {booking.status === "pending_payment" ||
                  (booking.canCancel && ["confirmed", "partially_cancelled"].includes(booking.status)) ? (
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                    <p className="text-[11px] text-muted">
                      {booking.status === "pending_payment"
                        ? "Có thể hủy toàn bộ đơn trước khi thanh toán."
                        : booking.rooms === 0 || booking.checkIn <= today
                          ? "Hủy trước giờ đón 48 giờ: hoàn 100% dự kiến · trước 24 giờ: hoàn 50%."
                          : booking.refundable === false
                            ? "Hạng phòng không hoàn tiền."
                            : "Hủy trước 48 giờ: hoàn 100% dự kiến · trước 24 giờ: hoàn 50%."}
                    </p>
                    <CancelBookingButton
                      bookingId={booking.id}
                      code={booking.code}
                      rideOnly={booking.rooms === 0 || (booking.status !== "pending_payment" && booking.checkIn <= today)}
                    />
                  </div>
                ) : null}

                {booking.reviewId ? (
                  <p className="mt-3 rounded-lg bg-teal/5 px-3 py-2 text-xs font-semibold text-teal-dark">
                    Bạn đã đánh giá {booking.reviewScore?.toFixed(1)}/10 cho chỗ nghỉ này.
                  </p>
                ) : null}

                {!booking.reviewId &&
                booking.hasStay && booking.checkOut <= today &&
                ["confirmed", "completed", "partially_cancelled"].includes(booking.status) ? (
                  <ReviewForm bookingId={booking.id} hotelName={booking.hotelName} />
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
