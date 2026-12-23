import { DashboardShell, type DashboardLink, type DashboardProps } from "./dashboard-shell";

const NAV: DashboardLink[] = [
  { href: "/partner", label: "Chuyến xe", icon: "calendarCheck" },
  { href: "/partner/fleet", label: "Xe & tài xế", icon: "users" },
  { href: "/partner/reports", label: "Báo cáo", icon: "chart" },
];

export function PartnerShell({ children, user }: DashboardProps) {
  return (
    <DashboardShell
      user={user}
      nav={NAV}
      title="Partner Center"
      subtitle="Nhận chuyến và điều xe"
      roleLabel="Đối tác"
    >
      {children}
    </DashboardShell>
  );
}
