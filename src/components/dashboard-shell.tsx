"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import type { SessionUser } from "@/lib/auth-shared";
import { Icon, type IconName } from "./icons";

export type DashboardLink = { href: string; label: string; icon: IconName };
export type DashboardProps = { children: ReactNode; user: SessionUser };

type ShellProps = DashboardProps & {
  nav: DashboardLink[];
  title: string;
  subtitle: string;
  roleLabel: string;
};

function Logout({ mobile = false }: { mobile?: boolean }) {
  return (
    <form action="/api/auth/logout" method="post" className={mobile ? "shrink-0 lg:hidden" : "mt-1"}>
      <button
        type="submit"
        className={mobile
          ? "btn btn-outline btn-sm"
          : "flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-white hover:bg-white/10"}
      >
        {!mobile && <Icon name="arrowRight" size={15} className="rotate-180" />}
        Đăng xuất
      </button>
    </form>
  );
}

export function DashboardShell({ children, user, nav, title, subtitle, roleLabel }: ShellProps) {
  const pathname = usePathname();
  const main = useRef<HTMLElement>(null);
  const admin = user.role === "admin";

  useEffect(() => {
    if (!window.location.hash) main.current?.scrollTo(0, 0);
  }, [pathname]);

  function links(mobile = false) {
    return nav.map(({ href, label, icon }) => {
      const active = pathname === href || (href !== nav[0].href && pathname.startsWith(`${href}/`));
      const desktopStyle = active ? "bg-white/15 text-white" : "text-white/75 hover:bg-white/10 hover:text-white";
      const mobileStyle = active ? "bg-navy text-white" : "bg-sand text-ink";
      return (
        <Link
          key={href}
          href={href}
          aria-current={active ? "page" : undefined}
          className={mobile
            ? `flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold ${mobileStyle}`
            : `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${desktopStyle}`}
        >
          <Icon name={icon} size={mobile ? 13 : 18} />
          {label}
        </Link>
      );
    });
  }

  return (
    <div className={`min-h-dvh bg-cream lg:grid lg:h-dvh lg:grid-rows-1 lg:overflow-hidden ${admin ? "lg:grid-cols-[240px_minmax(0,1fr)]" : "lg:grid-cols-[252px_minmax(0,1fr)]"}`}>
      <aside className={`hidden min-h-0 flex-col text-white lg:flex ${admin ? "bg-[linear-gradient(180deg,#0b1f33_0%,#101f2e_100%)]" : "bg-[linear-gradient(180deg,#0e2a47_0%,#0b1f33_100%)]"}`}>
        <div className="shrink-0 border-b border-white/10 p-5">
          <Link href={admin ? "/admin" : "/"} className="flex items-center gap-2">
            <span className={`grid h-8 w-8 place-items-center rounded-lg text-white ${admin ? "bg-coral" : "bg-teal"}`}>
              <Icon name={admin ? "shield" : "book"} size={18} />
            </span>
            <span className="font-display text-lg font-extrabold">SmartBook</span>
          </Link>
          <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.18em] text-white/65">{title}</p>
        </div>
        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-3" aria-label={title}>
          {links()}
        </nav>
        <div className="shrink-0 border-t border-white/10 p-3">
          <Link href="/" className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-white/75 hover:bg-white/10">
            <Icon name="home" size={15} />
            Trang khách
          </Link>
          <Link href="/account" className="mt-1 flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-white/75 hover:bg-white/10">
            <Icon name="users" size={15} />
            Tài khoản của tôi
          </Link>
          <Logout />
        </div>
      </aside>

      <div className="min-h-0 min-w-0 lg:flex lg:flex-col">
        <header className="sticky top-0 z-30 shrink-0 border-b border-line bg-white/95 backdrop-blur">
          <div className="flex items-center justify-between gap-3 px-4 py-3 lg:px-8">
            <div className="shrink-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-muted">{title}</p>
              <p className="hidden text-sm font-bold sm:block">{subtitle}</p>
            </div>
            <div className="flex min-w-0 items-center gap-2">
              <span className="chip min-w-0" title={user.email}>
                <span className="truncate">{user.fullName} · {roleLabel}</span>
              </span>
              <Link href="/" className="btn btn-outline btn-sm hidden shrink-0 items-center gap-1.5 sm:inline-flex">
                <Icon name="home" size={14} />
                Trang khách
              </Link>
              <Logout mobile />
            </div>
          </div>
          <nav className="flex max-h-[30dvh] flex-wrap gap-1 overflow-y-auto overscroll-contain px-3 pb-3 lg:hidden" aria-label={title}>
            {links(true)}
          </nav>
        </header>
        <main ref={main} className="min-h-0 min-w-0 p-4 lg:flex-1 lg:overflow-auto lg:overscroll-contain lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
