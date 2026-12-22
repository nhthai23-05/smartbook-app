import { AdminHostRequestActions } from "@/components/admin-host-request-actions";
import { requireRole } from "@/lib/auth-server";
import { formatDate } from "@/lib/format";
import { listHostRequests } from "@/lib/host-requests";

export const metadata = { title: "Yêu cầu host · Admin" };
export const dynamic = "force-dynamic";

const STATUS = {
  PENDING: { label: "Chờ duyệt", tone: "chip-gold" },
  APPROVED: { label: "Đã duyệt", tone: "chip-teal" },
  REJECTED: { label: "Đã từ chối", tone: "chip" },
} as const;

export default async function AdminHostRequestsPage() {
  await requireRole("admin", "/admin/host-requests");
  const requests = await listHostRequests();
  const pending = requests.filter((request) => request.status === "PENDING").length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold">Yêu cầu trở thành host</h1>
        <p className="mt-1 text-sm text-muted">
          {pending} yêu cầu đang chờ. Duyệt xong, tài khoản được cấp quyền host và tự đăng chỗ nghỉ (chỗ nghỉ vẫn cần duyệt riêng).
        </p>
      </div>

      {requests.length === 0 ? (
        <div className="card p-6 text-sm text-muted" data-testid="host-requests-empty">Chưa có yêu cầu nào.</div>
      ) : (
        <ul className="space-y-4" data-testid="host-request-list">
          {requests.map((request) => {
            const status = STATUS[request.status];
            return (
              <li key={request.id} className="card p-5" data-testid="host-request-item" data-status={request.status}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-display text-lg font-extrabold">{request.propertyName}</p>
                    <p className="text-sm text-muted">
                      {request.propertyType} · {request.roomCount} phòng · {request.address}, {request.city}
                    </p>
                  </div>
                  <span className={`chip ${status.tone}`}>{status.label}</span>
                </div>
                <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  {(
                    [
                      ["Tài khoản", `${request.userName} · ${request.userEmail}`],
                      ["Người liên hệ", `${request.contactName} · ${request.phone}`],
                      ["Chủ sở hữu / doanh nghiệp", request.businessName],
                      ["Mã số thuế", request.taxCode ?? "—"],
                      ["Website", request.website ?? "—"],
                      ["Gửi ngày", formatDate(request.createdAt.slice(0, 10))],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs font-bold uppercase tracking-wider text-muted">{label}</dt>
                      <dd className="break-words font-semibold">{value}</dd>
                    </div>
                  ))}
                </dl>
                {request.message ? (
                  <p className="mt-3 rounded-lg bg-sand px-3 py-2 text-sm">{request.message}</p>
                ) : null}
                {request.status === "PENDING" ? (
                  <AdminHostRequestActions requestId={request.id} />
                ) : request.decisionNote ? (
                  <p className="mt-3 text-sm text-muted">Lý do: {request.decisionNote}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
