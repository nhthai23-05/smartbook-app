import Link from "next/link";
import stats from "@/data/admin-stats.json";
import { requireRole } from "@/lib/auth-server";
import { getAdminDashboardData } from "@/lib/admin";
import { listHostRequests } from "@/lib/host-requests";
import { formatDate, statusLabel, statusTone, vnd } from "@/lib/format";
import { Icon, type IconName } from "@/components/icons";

export const metadata = { title: "Tổng quan · Admin" };

export default async function AdminDashboardPage() {
  await requireRole("admin", "/admin");
  const [data, hostRequests] = await Promise.all([getAdminDashboardData(), listHostRequests()]);
  const { counts } = data;
  const pendingRequests = hostRequests.filter((request) => request.status === "PENDING");
  const pendingTotal = counts.pendingSubmissions + pendingRequests.length;
  const maxBookings = Math.max(1, ...data.monthly.map((month) => month.bookings));
  const maxRevenue = Math.max(1, ...data.monthly.map((month) => month.revenue));

  const kpis: { label: string; value: string; sub: string; icon: IconName; tone: string }[] = [
    {
      label: "Chỗ nghỉ live",
      value: String(counts.hotelsLive),
      sub: `${counts.hotelsTotal} tổng · ${pendingTotal} chờ duyệt`,
      icon: "building",
      tone: "bg-teal/10 text-teal-dark",
    },
    {
      label: "Booking",
      value: new Intl.NumberFormat("vi-VN").format(counts.bookings),
      sub: `${counts.cancelled} đã hủy`,
      icon: "calendarCheck",
      tone: "bg-navy/10 text-navy",
    },
    {
      label: "Doanh thu",
      value: vnd(counts.revenue),
      sub: "Confirmed + completed",
      icon: "chart",
      tone: "bg-teal/10 text-teal-dark",
    },
    {
      label: "Người dùng",
      value: new Intl.NumberFormat("vi-VN").format(counts.users),
      sub: "Tài khoản trong DB",
      icon: "users",
      tone: "bg-gold/20 text-[#8a5a00]",
    },
    {
      label: "Đánh giá",
      value: new Intl.NumberFormat("vi-VN").format(counts.reviews),
      sub: "Đang quản lý",
      icon: "star",
      tone: "bg-coral/10 text-coral-dark",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold">Tổng quan hệ thống</h1>
          <p className="mt-1 text-sm text-muted">KPI vận hành đọc trực tiếp từ cơ sở dữ liệu.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/properties" className="btn btn-outline btn-sm">
            Duyệt chỗ nghỉ
            {counts.pendingSubmissions > 0 ? (
              <span className="ml-1 rounded-full bg-coral px-1.5 text-[10px] text-white">{counts.pendingSubmissions}</span>
            ) : null}
          </Link>
          <Link href="/admin/bookings" className="btn btn-outline btn-sm">Xem booking</Link>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {kpis.map((kpi) => (
          <div key={kpi.label} className="card p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">{kpi.label}</p>
                <p className="mt-2 text-xl font-extrabold">{kpi.value}</p>
                <p className="mt-1 text-[10px] text-muted">{kpi.sub}</p>
              </div>
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${kpi.tone}`}>
                <Icon name={kpi.icon} size={17} />
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.4fr_1fr]">
        <section className="card min-w-0 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-extrabold">Booking theo tháng</h2>
            <span className="text-xs text-muted">12 tháng gần nhất · DB</span>
          </div>
          <div className="mt-5 flex h-56 items-end gap-1.5">
            {data.monthly.map((month) => (
              <div key={month.month} className="flex flex-1 flex-col items-center gap-1">
                <div
                  className="w-full rounded-t bg-navy/80 transition hover:bg-navy"
                  style={{ height: `${Math.max(6, (month.bookings / maxBookings) * 180)}px` }}
                  title={`${month.label}: ${month.bookings} booking · ${vnd(month.revenue)}`}
                />
                <span className="text-[10px] font-semibold text-muted">{month.label}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">
            Doanh thu tháng cao nhất: {vnd(maxRevenue)}.
          </p>
        </section>

        <section className="card min-w-0 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-extrabold">Hồ sơ chờ duyệt</h2>
            <Link href="/admin/properties" className="text-sm font-semibold text-teal-dark hover:underline">
              Xem tất cả
            </Link>
          </div>
          {data.pending.length === 0 && pendingRequests.length === 0 ? (
            <p className="mt-4 rounded-xl bg-sand p-4 text-sm text-muted">Không có hồ sơ nào đang chờ duyệt.</p>
          ) : (
            <div className="mt-4 space-y-2">
              {pendingRequests.map((request) => (
                <Link
                  key={request.id}
                  href="/admin/properties#yeu-cau-host"
                  className="block rounded-xl bg-sand px-3 py-2 hover:bg-sand/70"
                  data-testid="pending-host-request"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold">{request.propertyName}</p>
                    <span className="chip chip-gold">Yêu cầu làm host</span>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {request.userName} · {request.city} · {request.roomCount} phòng ·{" "}
                    {formatDate(request.createdAt.slice(0, 10))}
                  </p>
                </Link>
              ))}
              {data.pending.map((submission) => (
                <div key={submission.id} className="rounded-xl bg-sand px-3 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold">{submission.name}</p>
                    <span className="chip chip-gold">Hồ sơ chỗ nghỉ</span>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {submission.hostName} · {submission.city} · {submission.roomCount} phòng ·{" "}
                    {formatDate(submission.createdAt.slice(0, 10))}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <section className="card min-w-0 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-extrabold">Booking gần đây</h2>
            <Link href="/admin/bookings" className="text-sm font-semibold text-teal-dark hover:underline">Tất cả</Link>
          </div>
          <div
            className="mt-3 overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label="Booking gần đây"
          >
            <table className="w-full min-w-[440px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="py-2">Mã</th>
                  <th className="py-2">Khách</th>
                  <th className="py-2">Tổng</th>
                  <th className="py-2">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {data.recentBookings.map((booking) => (
                  <tr key={booking.id} className="border-t border-line">
                    <td className="py-2 pr-2 font-mono text-xs font-bold whitespace-nowrap">{booking.code}</td>
                    <td className="py-2 pr-2">
                      <p className="font-semibold">{booking.guestName}</p>
                      <p className="truncate text-[11px] text-muted">
                        {booking.hotelName} · {formatDate(booking.checkIn)}
                      </p>
                    </td>
                    <td className="py-2 pr-2 font-semibold whitespace-nowrap">{vnd(booking.total)}</td>
                    <td className="py-2 whitespace-nowrap">
                      <span className={`chip ${statusTone(booking.status)}`}>{statusLabel(booking.status)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card min-w-0 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-extrabold">Chỗ nghỉ rating cao</h2>
            <Link href="/admin/properties" className="text-sm font-semibold text-teal-dark hover:underline">Tất cả</Link>
          </div>
          <div className="mt-3 space-y-2">
            {data.topHotels.map((hotel) => (
              <div key={hotel.id} className="flex items-center justify-between gap-3 rounded-xl bg-sand px-3 py-2">
                <div>
                  <Link href={`/hotel/${hotel.slug}`} className="text-sm font-bold hover:text-teal-dark">
                    {hotel.name}
                  </Link>
                  <p className="text-xs text-muted">
                    {hotel.city} · {hotel.reviews} review
                  </p>
                </div>
                <span className="rounded-md bg-teal-dark px-1.5 py-0.5 text-xs font-bold text-white">
                  {hotel.rating.toFixed(1)}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-extrabold">Dữ liệu tham chiếu TidyTuesday</h2>
            <p className="mt-1 text-xs text-muted">
              Open dataset tổng hợp, chỉ dùng để đối chiếu; không phải dữ liệu vận hành SmartBook.
            </p>
          </div>
          <Link href="/admin/audit" className="btn btn-outline btn-sm">Audit log</Link>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Booking gốc", new Intl.NumberFormat("vi-VN").format(stats.totals.bookings)],
            ["Tỷ lệ hủy", `${stats.totals.cancelRate}%`],
            ["ADR trung bình", stats.totals.avgAdr.toFixed(1)],
            ["Lead time TB", `${stats.totals.avgLeadTime.toFixed(0)} ngày`],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl bg-sand px-3 py-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted">{label}</p>
              <p className="mt-1 text-lg font-extrabold">{value}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
