import Link from "next/link";
import { requireRole } from "@/lib/auth-server";
import { getAdminReviews } from "@/lib/admin";
import { formatDate } from "@/lib/format";
import { AdminReviewToggle } from "@/components/admin-review-toggle";

export const metadata = { title: "Đánh giá · Admin" };

type SearchParams = Promise<{ q?: string; status?: string }>;

export default async function AdminReviewsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireRole("admin", "/admin/reviews");
  const params = await searchParams;
  const query = (params.q ?? "").trim().toLowerCase();
  const status = params.status ?? "all";
  const reviews = await getAdminReviews();
  const filtered = reviews.filter((review) => {
    if (status === "hidden" && !review.hidden) return false;
    if (status === "visible" && review.hidden) return false;
    if (query) {
      const haystack = `${review.hotelName} ${review.author} ${review.title} ${review.body}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
  const hidden = reviews.filter((review) => review.hidden).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold">Đánh giá</h1>
        <p className="mt-1 text-sm text-muted">
          Kiểm duyệt review hiển thị công khai. Ẩn review sẽ cập nhật lại điểm và số lượng đánh giá của chỗ nghỉ.
        </p>
      </div>

      <form action="/admin/reviews" method="get" className="card flex flex-wrap items-center gap-3 p-4">
        <input name="q" defaultValue={params.q ?? ""} className="input max-w-sm" placeholder="Tìm chỗ nghỉ, khách, nội dung…" />
        <select name="status" defaultValue={status} className="input max-w-44" aria-label="Lọc theo trạng thái đánh giá">
          <option value="all">Tất cả · {reviews.length}</option>
          <option value="visible">Đang hiển thị · {reviews.length - hidden}</option>
          <option value="hidden">Đã ẩn · {hidden}</option>
        </select>
        <button type="submit" className="btn btn-outline btn-sm">Lọc</button>
        <span className="text-sm text-muted">{filtered.length} đánh giá</span>
      </form>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[1000px] text-left text-sm">
          <thead className="bg-sand text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Chỗ nghỉ</th>
              <th className="px-4 py-3">Khách</th>
              <th className="px-4 py-3">Điểm</th>
              <th className="px-4 py-3">Nội dung</th>
              <th className="px-4 py-3">Ngày lưu trú</th>
              <th className="px-4 py-3">Trạng thái</th>
              <th className="px-4 py-3">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((review) => (
              <tr key={review.id} className="border-t border-line align-top">
                <td className="px-4 py-3">
                  <Link href={`/hotel/${review.hotelSlug}`} className="font-semibold hover:text-teal-dark">
                    {review.hotelName}
                  </Link>
                </td>
                <td className="px-4 py-3 text-xs">
                  {review.author}
                  <span className="block text-muted">{review.country}</span>
                </td>
                <td className="px-4 py-3">
                  <span className="rounded-md bg-teal-dark px-1.5 py-0.5 text-xs font-bold text-white">
                    {review.score.toFixed(1)}
                  </span>
                </td>
                <td className="max-w-md px-4 py-3 text-xs">
                  <p className="font-semibold text-ink">{review.title}</p>
                  <p className="mt-0.5 text-muted">{review.body}</p>
                </td>
                <td className="px-4 py-3 text-xs text-muted">{formatDate(review.stayDate)}</td>
                <td className="px-4 py-3">
                  <span className={`chip ${review.hidden ? "chip-coral" : "chip-teal"}`}>
                    {review.hidden ? "Đã ẩn" : "Hiển thị"}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <AdminReviewToggle reviewId={review.id} hidden={review.hidden} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 ? <p className="p-6 text-center text-sm text-muted">Không có đánh giá khớp.</p> : null}
      </div>
    </div>
  );
}
