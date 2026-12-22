import Link from "next/link";
import { requireRole } from "@/lib/auth-server";
import { getAdminBookings } from "@/lib/admin";
import { formatDate, statusLabel, statusTone, todayISO, vnd } from "@/lib/format";
import { CancelBookingButton } from "@/components/cancel-booking-button";

export const metadata = { title: "Booking · Admin" };

type SearchParams = Promise<{ status?: string; q?: string }>;

export default async function AdminBookingsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireRole("admin", "/admin/bookings");
  const params = await searchParams;
  const status = params.status ?? "all";
  const query = (params.q ?? "").trim().toLowerCase();
  const bookings = await getAdminBookings();
  const filtered = bookings.filter((booking) => {
    if (status !== "all" && booking.status !== status) return false;
    if (query) {
      const haystack =
        `${booking.code} ${booking.hotelName} ${booking.guestName} ${booking.guestEmail} ${booking.userEmail ?? ""}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
  const statuses = [
    "all", "confirmed", "pending_payment", "partially_cancelled", "cancelled", "expired", "unfulfillable", "completed",
  ] as const;
  const today = todayISO();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold">Booking</h1>
        <p className="mt-1 text-sm text-muted">
          {bookings.length} booking gần nhất trong hệ thống. Admin có thể hủy booking trước ngày nhận phòng.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {statuses.map((value) => {
          const count =
            value === "all" ? bookings.length : bookings.filter((booking) => booking.status === value).length;
          return (
            <Link
              key={value}
              href={`/admin/bookings?status=${value}`}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                status === value ? "bg-ink text-white" : "bg-white text-ink ring-1 ring-line"
              }`}
            >
              {value === "all" ? "Tất cả" : statusLabel(value)} · {count}
            </Link>
          );
        })}
      </div>

      <form action="/admin/bookings" method="get" className="card flex flex-wrap items-center gap-3 p-4">
        <input type="hidden" name="status" value={status} />
        <input name="q" defaultValue={params.q ?? ""} className="input max-w-sm" placeholder="Tìm mã, khách, email, chỗ nghỉ…" />
        <button type="submit" className="btn btn-outline btn-sm">Tìm</button>
        <span className="text-sm text-muted">{filtered.length} booking</span>
      </form>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[1080px] text-left text-sm">
          <thead className="bg-sand text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Mã</th>
              <th className="px-4 py-3">Chỗ nghỉ / phòng</th>
              <th className="px-4 py-3">Khách</th>
              <th className="px-4 py-3">Ngày</th>
              <th className="px-4 py-3">Tổng</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((booking) => {
              const canCancel =
                booking.checkIn > today &&
                (booking.status === "confirmed" ||
                  booking.status === "partially_cancelled" ||
                  booking.status === "pending_payment");
              return (
                <tr key={booking.id} className="border-t border-line align-top">
                  <td className="px-4 py-3 font-mono text-xs font-bold whitespace-nowrap">{booking.code}</td>
                  <td className="px-4 py-3">
                    <Link href={`/hotel/${booking.hotelSlug}`} className="font-semibold hover:text-teal-dark">
                      {booking.hotelName}
                    </Link>
                    <p className="text-[11px] text-muted">{booking.roomName} · {booking.rooms} phòng</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{booking.guestName}</p>
                    <p className="text-[11px] text-muted">{booking.guestEmail}</p>
                    {booking.userEmail && booking.userEmail !== booking.guestEmail ? (
                      <p className="text-[10px] text-muted">Tài khoản: {booking.userEmail}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {formatDate(booking.checkIn)} → {formatDate(booking.checkOut)}
                    <span className="block">{booking.nights} đêm</span>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{vnd(booking.total)}</p>
                    {booking.refundTotal ? (
                      <p className="text-[10px] text-muted">Hoàn: {vnd(booking.refundTotal)}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`chip ${statusTone(booking.status)}`}>{statusLabel(booking.status)}</span>
                  </td>
                  <td className="px-4 py-3">
                    {canCancel ? (
                      <CancelBookingButton bookingId={booking.id} code={booking.code} />
                    ) : (
                      <span className="text-[11px] text-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length === 0 ? <p className="p-6 text-center text-sm text-muted">Không có booking khớp.</p> : null}
      </div>
    </div>
  );
}
