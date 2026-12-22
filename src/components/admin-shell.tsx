"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import type { SessionUser } from "@/lib/auth-shared";
import { Icon, type IconName } from "./icons";

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/admin", label: "Tổng quan", icon: "chart" },
  { href: "/admin/properties", label: "Chỗ nghỉ", icon: "building" },
  { href: "/admin/bookings", label: "Booking", icon: "calendarCheck" },
  { href: "/admin/transport", label: "Vận chuyển", icon: "mapPin" },
  { href: "/admin/incidents", label: "Sự cố", icon: "shield" },
  { href: "/admin/finance", label: "Đối soát", icon: "chart" },
  { href: "/admin/reports", label: "Báo cáo", icon: "spark" },
  { href: "/admin/users", label: "Người dùng", icon: "users" },
  { href: "/admin/host-requests", label: "Yêu cầu host", icon: "home" },
  { href: "/admin/reviews", label: "Đánh giá", icon: "star" },
  { href: "/admin/audit", label: "Audit log", icon: "shield" },
];

export function AdminShell({ children, user }: { children: ReactNode; user: SessionUser }) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-cream lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="hidden bg-[linear-gradient(180deg,#0b1f33_0%,#101f2e_100%)] text-white lg:flex lg:flex-col">
        <div className="border-b border-white/10 p-5">
          <Link href="/admin" className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-coral text-white">
              <Icon name="shield" size={18} />
            </span>
            <span className="font-display text-lg font-extrabold">SmartBook</span>
          </Link>
          <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.18em] text-white/45">Admin Console</p>
        </div>
        <nav className="flex-1 space-y-1 p-3" aria-label="Admin navigation">
          {NAV.map((item) => {
            const active = item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                  active ? "bg-white/15 text-white" : "text-white/60 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon name={item.icon} size={18} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-white/10 p-3">
          <Link href="/" className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-white/60 hover:bg-white/10">
            <Icon name="arrowRight" size={15} className="rotate-180" />
            Trang khách
          </Link>
          <Link href="/account" className="mt-1 flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-white/60 hover:bg-white/10">
            <Icon name="users" size={15} />
            Tài khoản của tôi
          </Link>
          <form action="/api/auth/logout" method="post">
            <button
              type="submit"
              className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-white/40 hover:bg-white/10"
            >
              <Icon name="arrowRight" size={15} className="rotate-180" />
              Đăng xuất
            </button>
          </form>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 border-b border-line bg-white/95 backdrop-blur">
          <div className="flex items-center justify-between gap-3 px-4 py-3 lg:px-8">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">Admin Console</p>
              <p className="text-sm font-bold">Vận hành SmartBook</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="chip max-w-[55vw] truncate" title={user.email}>
                {user.fullName} · Admin
              </span>
              <Link href="/" className="btn btn-outline btn-sm hidden items-center gap-1.5 sm:inline-flex">
                <Icon name="home" size={14} />
                Trang khách
              </Link>
            </div>
          </div>
          <nav className="flex flex-wrap gap-1 px-3 pb-3 lg:hidden" aria-label="Admin navigation mobile">
            {NAV.map((item) => {
              const active = item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold ${
                    active ? "bg-ink text-white" : "bg-sand text-ink"
                  }`}
                >
                  <Icon name={item.icon} size={13} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </header>
        <main className="p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
