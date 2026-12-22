import { redirect } from "next/navigation";
import { HostRequestForm } from "@/components/host-request-form";
import { requireUser } from "@/lib/auth-server";
import { destinations } from "@/lib/data";
import { dbQuery } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { PROPERTY_TYPES, getLatestHostRequest } from "@/lib/host-requests";

export const metadata = { title: "Đăng chỗ nghỉ trên SmartBook" };
export const dynamic = "force-dynamic";

export default async function BecomeHostPage() {
  const user = await requireUser("/become-host");
  if (user.role === "host") redirect("/host/onboarding");
  if (user.role === "admin") redirect("/admin");
  if (user.role === "partner") redirect("/partner");

  const [latest, phoneRows] = await Promise.all([
    getLatestHostRequest(user.id),
    dbQuery<{ phone: string | null }>("select phone from users where id = $1", [user.id]),
  ]);
  const pending = latest?.status === "PENDING";

  return (
    <div className="container-page max-w-3xl py-10">
      <h1 className="font-display text-3xl font-extrabold">Đăng chỗ nghỉ trên SmartBook</h1>
      <p className="mt-2 text-sm leading-6 text-muted">
        Tài khoản host do quản trị viên cấp để đảm bảo chỗ nghỉ là thật. Hãy gửi thông tin bên dưới; sau khi được duyệt, bạn
        sẽ đăng chỗ nghỉ, phòng, ảnh và giá ngay trong Host Center.
      </p>

      {latest?.status === "REJECTED" ? (
        <div className="mt-6 rounded-xl border border-coral/40 bg-coral/10 p-4 text-sm" role="status" data-testid="host-request-rejected">
          <p className="font-bold text-coral-dark">Yêu cầu trước của bạn chưa được chấp nhận</p>
          <p className="mt-1">{latest.decisionNote}</p>
          <p className="mt-1 text-xs text-muted">
            Bạn có thể chỉnh lại thông tin và gửi yêu cầu mới.
          </p>
        </div>
      ) : null}

      {pending && latest ? (
        <section className="card mt-6 p-6" data-testid="host-request-pending">
          <span className="chip chip-gold">Đang chờ duyệt</span>
          <h2 className="mt-3 font-display text-xl font-extrabold">Chúng tôi đã nhận yêu cầu của bạn</h2>
          <p className="mt-1 text-sm text-muted">
            Gửi ngày {formatDate(latest.createdAt.slice(0, 10))}. Khi quản trị viên duyệt xong, tài khoản này sẽ có quyền host;
            bạn chỉ cần tải lại trang này.
          </p>
          <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {(
              [
                ["Người liên hệ", latest.contactName],
                ["Điện thoại", latest.phone],
                ["Chủ sở hữu / doanh nghiệp", latest.businessName],
                ["Mã số thuế", latest.taxCode ?? "—"],
                ["Chỗ nghỉ", `${latest.propertyName} (${latest.propertyType})`],
                ["Số phòng", String(latest.roomCount)],
                ["Địa chỉ", `${latest.address}, ${latest.city}`],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs font-bold uppercase tracking-wider text-muted">{label}</dt>
                <dd className="font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : (
        <div className="mt-6">
          <HostRequestForm
            types={PROPERTY_TYPES}
            cities={destinations.map((destination) => destination.name)}
            defaults={{ name: user.fullName ?? "", phone: phoneRows[0]?.phone ?? "" }}
          />
        </div>
      )}
    </div>
  );
}
