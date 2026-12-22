"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { roleHome, type SessionUser } from "@/lib/auth-shared";
import { Icon, type IconName } from "./icons";
import { Logo } from "./logo";

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Lưu trú", icon: "bed" },
  { href: "/deals", label: "Ưu đãi", icon: "tag" },
  { href: "/genius", label: "Genius", icon: "sparkles" },
  { href: "/favorites", label: "Đã lưu", icon: "heart" },
  { href: "/help", label: "Trợ giúp", icon: "helpCircle" },
];

const ROLE_LABEL: Record<string, string> = {
  customer: "Khách",
  host: "Host",
  admin: "Admin",
};

export function SiteHeader() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as { user?: SessionUser | null };
        if (active) setUser(data.user ?? null);
      })
      .catch(() => {
        if (active) setUser(null);
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  return (
    <header className="sticky top-0 z-50 border-b border-white/10 bg-[linear-gradient(100deg,#0e2a47_0%,#0b1f33_55%,#103b5a_100%)] text-white shadow-lg shadow-navy/10">
      <div className="container-page flex h-[68px] items-center justify-between gap-4">
        <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="SmartBook — trang chủ">
          <Logo tone="dark" size={34} />
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Điều hướng chính">
          {NAV.map((item) => {
            const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold transition ${
                  active ? "bg-white/15 text-white shadow-inner" : "text-white/72 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon name={item.icon} size={17} />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          {user ? (
            <>
              <Link
                href={roleHome(user.role)}
                className="hidden max-w-36 items-center gap-1.5 rounded-full border border-white/20 px-3 py-1.5 text-xs font-semibold text-white/90 hover:bg-white/10 sm:inline-flex"
                title={user.email}
              >
                <span className="grid h-5 w-5 place-items-center rounded-full bg-teal-dark text-[10px] font-extrabold text-white">
                  {user.fullName.slice(0, 1).toUpperCase()}
                </span>
                <span className="truncate">{user.fullName.split(" ")[0]}</span>
                <span className="text-white/50">·</span>
                <span className="text-white/65">{ROLE_LABEL[user.role]}</span>
              </Link>
              <form action="/api/auth/logout" method="post" className="hidden sm:block">
                <button
                  type="submit"
                  aria-label="Đăng xuất"
                  className="grid h-9 w-9 place-items-center rounded-full border border-white/20 text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <Icon name="arrowRight" size={16} className="rotate-180" />
                </button>
              </form>
            </>
          ) : user === undefined ? (
            // Still asking the server who is signed in: keep the space instead of flashing "Đăng nhập".
            <span aria-hidden className="hidden h-9 w-28 sm:block" />
          ) : (
            <Link
              href="/login"
              className="hidden items-center gap-1.5 rounded-full border border-white/25 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-white/10 sm:flex"
            >
              <Icon name="users" size={14} />
              Đăng nhập
            </Link>
          )}

          <Link href="/host/onboarding" className="btn btn-primary btn-sm hidden items-center gap-1.5 sm:inline-flex">
            <Icon name="home" size={15} />
            Đăng chỗ nghỉ
          </Link>
          <button
            type="button"
            aria-label="Mở menu"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="grid h-9 w-9 place-items-center rounded-full border border-white/20 lg:hidden"
          >
            <Icon name={open ? "close" : "menu"} size={18} />
          </button>
        </div>
      </div>

      {open ? (
        <div className="border-t border-white/10 bg-navy/98 lg:hidden">
          <div className="container-page flex flex-col gap-1 py-3">
            {NAV.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setOpen(false)}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${
                    active ? "bg-white/15 text-white" : "text-white/80 hover:bg-white/10"
                  }`}
                >
                  <Icon name={item.icon} size={17} />
                  {item.label}
                </Link>
              );
            })}
            <Link
              href="/host/onboarding"
              onClick={() => setOpen(false)}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-teal hover:bg-white/10"
            >
              <Icon name="home" size={17} />
              Đăng chỗ nghỉ
            </Link>
            {user ? (
              <>
                <Link
                  href={roleHome(user.role)}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-white/80 hover:bg-white/10"
                >
                  <Icon name="users" size={17} />
                  {user.fullName} · {ROLE_LABEL[user.role]}
                </Link>
                <form action="/api/auth/logout" method="post">
                  <button
                    type="submit"
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-white/60 hover:bg-white/10"
                  >
                    <Icon name="arrowRight" size={17} className="rotate-180" />
                    Đăng xuất
                  </button>
                </form>
              </>
            ) : (
              <Link
                href="/login"
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-white/80 hover:bg-white/10"
              >
                <Icon name="users" size={17} />
                Đăng nhập
              </Link>
            )}
          </div>
        </div>
      ) : null}
    </header>
  );
}
