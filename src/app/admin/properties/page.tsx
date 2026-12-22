import Link from "next/link";
import { requireRole } from "@/lib/auth-server";
import { getHotelSummaries } from "@/lib/db";
import { getAdminHostSubmissions } from "@/lib/host";
import { formatDate, statusLabel, statusTone, typeLabel, vnd } from "@/lib/format";
import { AdminHostActions } from "@/components/admin-host-actions";
import { AdminHostRequestList } from "@/components/admin-host-request-list";
import { listHostRequests } from "@/lib/host-requests";

export const metadata = { title: "Chỗ nghỉ · Admin" };

type SearchParams = Promise<{ q?: string }>;

export default async function AdminPropertiesPage({ searchParams }: { searchParams: SearchParams }) {
  await requireRole("admin", "/admin/properties");
  const { q } = await searchParams;
  const query = (q ?? "").toLowerCase();
  const [submissions, hotels, hostRequests] = await Promise.all([
    getAdminHostSubmissions(),
    getHotelSummaries(),
    listHostRequests(),
  ]);
  const pendingRequests = hostRequests.filter((request) => request.status === "PENDING").length;
  const filtered = query
    ? hotels.filter((hotel) =>
        `${hotel.name} ${hotel.destination.name} ${hotel.type}`.toLowerCase().includes(query),
      )
    : hotels;
  const pending = submissions.filter((item) => item.status === "in_review").length;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-extrabold">Chỗ nghỉ</h1>
        <p className="mt-1 text-sm text-muted">
          Hai bước duyệt cho một chủ chỗ nghỉ: (1) duyệt yêu cầu làm host để cấp quyền, (2) duyệt hồ sơ chỗ nghỉ để hiển thị công khai. Phía dưới là catalog đang hiển thị.
        </p>
      </div>

      <section id="yeu-cau-host" aria-labelledby="host-requests-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="host-requests-title" className="font-display text-xl font-extrabold">1. Yêu cầu làm host</h2>
            <p className="mt-1 text-sm text-muted">
              {hostRequests.length} yêu cầu · {pendingRequests} đang chờ duyệt. Duyệt xong, tài khoản được cấp quyền host và có thể gửi hồ sơ chỗ nghỉ.
            </p>
          </div>
        </div>
        <div className="mt-4">
          <AdminHostRequestList requests={hostRequests} />
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-extrabold">2. Hồ sơ chỗ nghỉ</h2>
            <p className="mt-1 text-sm text-muted">
              {submissions.length} hồ sơ · {pending} đang chờ duyệt.
            </p>
          </div>
        </div>

        <div className="card mt-4 overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-sm">
            <thead className="bg-sand text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-3">Chỗ nghỉ</th>
                <th className="px-4 py-3">Host</th>
                <th className="px-4 py-3">Địa điểm</th>
                <th className="px-4 py-3">Phòng</th>
                <th className="px-4 py-3">Gửi lúc</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {submissions.map((item) => (
                <tr key={item.id} className="border-t border-line align-top">
                  <td className="px-4 py-3">
                    <p className="font-semibold">{item.name}</p>
                    <p className="text-[11px] text-muted">{typeLabel(item.type)} · {item.address}</p>
                    {item.hotelSlug && item.status === "live" ? (
                      <Link href={`/hotel/${item.hotelSlug}`} className="text-[11px] font-semibold text-teal-dark hover:underline">
                        Xem trang công khai
                      </Link>
                    ) : null}
                    {item.rejectionReason ? (
                      <p className="mt-1 text-[11px] text-coral-dark">Lý do: {item.rejectionReason}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <p className="font-semibold">{item.hostName}</p>
                    <p className="text-muted">{item.hostEmail}</p>
                  </td>
                  <td className="px-4 py-3 text-xs">{item.city}</td>
                  <td className="px-4 py-3 text-xs">{item.roomCount}</td>
                  <td className="px-4 py-3 text-xs text-muted">{formatDate(item.createdAt.slice(0, 10))}</td>
                  <td className="px-4 py-3">
                    <span className={`chip ${statusTone(item.status)}`}>{statusLabel(item.status)}</span>
                  </td>
                  <td className="px-4 py-3">
                    <AdminHostActions propertyId={item.id} status={item.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {submissions.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted">Chưa có hồ sơ host nào.</p>
          ) : null}
        </div>
      </section>

      <section>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-extrabold">Catalog đang hiển thị</h2>
            <p className="mt-1 text-sm text-muted">{filtered.length} / {hotels.length} chỗ nghỉ live.</p>
          </div>
          <form action="/admin/properties" method="get" className="flex gap-2">
            <input name="q" defaultValue={q ?? ""} className="input max-w-xs" placeholder="Tìm tên, điểm đến, loại…" />
            <button type="submit" className="btn btn-outline btn-sm">Tìm</button>
          </form>
        </div>

        <div className="card mt-4 overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-sand text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-3">Chỗ nghỉ</th>
                <th className="px-4 py-3">Điểm đến</th>
                <th className="px-4 py-3">Loại</th>
                <th className="px-4 py-3">Sao</th>
                <th className="px-4 py-3">Rating</th>
                <th className="px-4 py-3">Review</th>
                <th className="px-4 py-3">Giá từ</th>
                <th className="px-4 py-3">Nguồn</th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 60).map((hotel) => (
                <tr key={hotel.id} className="border-t border-line">
                  <td className="px-4 py-3">
                    <Link href={`/hotel/${hotel.slug}`} className="font-semibold hover:text-teal-dark">
                      {hotel.name}
                    </Link>
                    <p className="text-[11px] text-muted">{hotel.address}</p>
                  </td>
                  <td className="px-4 py-3 text-xs">{hotel.destination.name}</td>
                  <td className="px-4 py-3 text-xs">{typeLabel(hotel.type)}</td>
                  <td className="px-4 py-3 text-xs text-gold-dark">{"★".repeat(hotel.stars)}</td>
                  <td className="px-4 py-3">
                    <span className="rounded-md bg-teal-dark px-1.5 py-0.5 text-xs font-bold text-white">
                      {hotel.rating.toFixed(1)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs">{hotel.reviewCount}</td>
                  <td className="px-4 py-3 font-semibold">{vnd(hotel.priceFrom)}</td>
                  <td className="px-4 py-3 text-xs">
                    {hotel.source === "osm" ? (
                      <span className="chip chip-gold">OSM</span>
                    ) : (
                      <span className="chip chip-teal">SmartBook</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
