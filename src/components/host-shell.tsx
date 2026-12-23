import { DashboardShell, type DashboardLink, type DashboardProps } from "./dashboard-shell";

const NAV: DashboardLink[] = [
  { href: "/host", label: "Tổng quan", icon: "chart" },
  { href: "/host/onboarding", label: "Đăng chỗ nghỉ", icon: "home" },
  { href: "/host/properties", label: "Chỗ nghỉ", icon: "building" },
  { href: "/host/reservations", label: "Đặt phòng", icon: "calendarCheck" },
  { href: "/host/front-desk", label: "Lễ tân", icon: "users" },
  { href: "/host/kiosk", label: "Kiosk", icon: "check" },
  { href: "/host/calendar", label: "Lịch & giá", icon: "calendar" },
  { href: "/host/analytics", label: "Phân tích", icon: "spark" },
  { href: "/host/reports", label: "Báo cáo", icon: "chart" },
];

export function HostShell({ children, user }: DashboardProps) {
  return (
    <DashboardShell
      user={user}
      nav={NAV}
      title="Host Center"
      subtitle="Quản lý chỗ nghỉ của bạn"
      roleLabel="Host"
    >
      {children}
    </DashboardShell>
  );
}
