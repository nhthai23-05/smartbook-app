import { AdminHostRequestActions } from "@/components/admin-host-request-actions";
import { formatDate } from "@/lib/format";
import type { HostRequestView } from "@/lib/host-requests";

const STATUS = {
  PENDING: { label: "Chờ duyệt", tone: "chip-gold" },
  APPROVED: { label: "Đã duyệt", tone: "chip-teal" },
  REJECTED: { label: "Đã từ chối", tone: "chip" },
} as const;

/** The admin's list of requests to become a host, with approve and reject for the pending ones. */
export function AdminHostRequestList({ requests }: { requests: HostRequestView[] }) {
  if (requests.length === 0) {
    return <div className="card p-6 text-sm text-muted" data-testid="host-requests-empty">Chưa có yêu cầu nào.</div>;
  }
  return (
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
            {request.message ? <p className="mt-3 rounded-lg bg-sand px-3 py-2 text-sm">{request.message}</p> : null}
            {request.status === "PENDING" ? (
              <AdminHostRequestActions requestId={request.id} />
            ) : request.decisionNote ? (
              <p className="mt-3 text-sm text-muted">Lý do: {request.decisionNote}</p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
