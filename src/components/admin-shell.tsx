import { DashboardShell, type DashboardLink, type DashboardProps } from "./dashboard-shell";

const NAV: DashboardLink[] = [
  { href: "/admin", label: "Tổng quan", icon: "chart" },
  { href: "/admin/properties", label: "Duyệt & chỗ nghỉ", icon: "building" },
  { href: "/admin/bookings", label: "Booking", icon: "calendarCheck" },
  { href: "/admin/transport", label: "Vận chuyển", icon: "mapPin" },
  { href: "/admin/incidents", label: "Sự cố", icon: "shield" },
  { href: "/admin/finance", label: "Đối soát", icon: "chart" },
  { href: "/admin/reports", label: "Báo cáo", icon: "spark" },
  { href: "/admin/users", label: "Người dùng", icon: "users" },
  { href: "/admin/reviews", label: "Đánh giá", icon: "star" },
  { href: "/admin/audit", label: "Audit log", icon: "shield" },
];

export function AdminShell({ children, user }: DashboardProps) {
  return (
    <DashboardShell
      user={user}
      nav={NAV}
      title="Admin Console"
      subtitle="Vận hành SmartBook"
      roleLabel="Admin"
    >
      {children}
    </DashboardShell>
  );
}
