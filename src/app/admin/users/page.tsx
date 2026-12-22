import { requireRole } from "@/lib/auth-server";
import { getAdminUsers } from "@/lib/admin";
import { formatDate, vnd } from "@/lib/format";
import { AdminRoleSelect } from "@/components/admin-role-select";

export const metadata = { title: "Người dùng · Admin" };

type SearchParams = Promise<{ q?: string; role?: string }>;

const ROLE_LABEL = {
  customer: "Khách",
  host: "Host",
  admin: "Admin",
  partner: "Đối tác xe",
} as const;

export default async function AdminUsersPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requireRole("admin", "/admin/users");
  const params = await searchParams;
  const query = (params.q ?? "").trim().toLowerCase();
  const roleFilter = params.role ?? "all";
  const users = await getAdminUsers();
  const filtered = users.filter((user) => {
    if (roleFilter !== "all" && user.role !== roleFilter) return false;
    if (query) {
      const haystack = `${user.fullName} ${user.email}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
  const counts = {
    all: users.length,
    customer: users.filter((user) => user.role === "customer").length,
    host: users.filter((user) => user.role === "host").length,
    admin: users.filter((user) => user.role === "admin").length,
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold">Người dùng</h1>
        <p className="mt-1 text-sm text-muted">
          Tài khoản thật trong hệ thống, số booking và tổng chi. Thay đổi vai sẽ thu hồi phiên đăng nhập của người đó.
        </p>
      </div>

      <form action="/admin/users" method="get" className="card flex flex-wrap items-center gap-3 p-4">
        <input name="q" defaultValue={params.q ?? ""} className="input max-w-xs" placeholder="Tìm tên hoặc email…" />
        <select name="role" defaultValue={roleFilter} className="input max-w-40" aria-label="Lọc theo vai trò">
          <option value="all">Tất cả vai · {counts.all}</option>
          <option value="customer">Khách · {counts.customer}</option>
          <option value="host">Host · {counts.host}</option>
          <option value="admin">Admin · {counts.admin}</option>
        </select>
        <button type="submit" className="btn btn-outline btn-sm">Lọc</button>
        <span className="text-sm text-muted">{filtered.length} người dùng</span>
      </form>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-sand text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Người dùng</th>
              <th className="px-4 py-3">Vai trò</th>
              <th className="px-4 py-3">Booking</th>
              <th className="px-4 py-3">Tổng chi</th>
              <th className="px-4 py-3">Tham gia</th>
              <th className="px-4 py-3">Đổi vai</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((user) => (
              <tr key={user.id} className="border-t border-line align-top">
                <td className="px-4 py-3">
                  <p className="font-semibold">{user.fullName}</p>
                  <p className="text-[11px] text-muted">{user.email}</p>
                </td>
                <td className="px-4 py-3">
                  <span className={`chip ${user.role === "admin" ? "chip-coral" : user.role === "host" ? "chip-gold" : "chip-teal"}`}>
                    {ROLE_LABEL[user.role]}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs">{user.bookings}</td>
                <td className="px-4 py-3 font-semibold">{vnd(user.spend)}</td>
                <td className="px-4 py-3 text-xs text-muted">{formatDate(user.createdAt.slice(0, 10))}</td>
                <td className="px-4 py-3">
                  <AdminRoleSelect userId={user.id} role={user.role} isSelf={user.id === admin.id} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length === 0 ? <p className="p-6 text-center text-sm text-muted">Không có người dùng khớp.</p> : null}
      </div>
    </div>
  );
}
