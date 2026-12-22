"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { SearchQuery } from "@/lib/types";
import { Icon, type IconName } from "./icons";

type Destination = { slug: string; name: string };

type Props = {
  destinations: Destination[];
  initial?: Partial<SearchQuery>;
  variant?: "hero" | "compact";
};

function subscribeNothing() {
  return () => {};
}

function range(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function toISODate(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDays(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  return toISODate(new Date(year, month - 1, day + days));
}

function openPicker(input: HTMLInputElement) {
  try {
    input.showPicker?.();
  } catch {
    // Trình duyệt không cho mở lịch tự động: người dùng vẫn bấm vào biểu tượng lịch được.
  }
}

function Field({
  icon,
  label,
  children,
  className = "",
}: {
  icon: IconName;
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 items-center gap-2.5 rounded-xl border border-line/80 bg-white px-3 py-2 ${className}`}>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sand text-teal-dark">
        <Icon name={icon} size={17} />
      </span>
      <label className="min-w-0 flex-1">
        <span className="label mb-0.5!">{label}</span>
        {children}
      </label>
    </div>
  );
}

export function SearchBar({ destinations, initial, variant = "hero" }: Props) {
  const router = useRouter();
  const [destination, setDestination] = useState(initial?.destination ?? "");
  const [checkin, setCheckin] = useState(initial?.checkin ?? "");
  const [checkout, setCheckout] = useState(initial?.checkout ?? "");
  const [adults, setAdults] = useState(initial?.adults ?? 2);
  const [children, setChildren] = useState(initial?.children ?? 0);
  const [rooms, setRooms] = useState(initial?.rooms ?? 1);
  const [guestOpen, setGuestOpen] = useState(false);
  const guestRef = useRef<HTMLDivElement>(null);
  const guestTriggerRef = useRef<HTMLButtonElement>(null);
  // Ngày hôm nay theo giờ máy người dùng; phía máy chủ trả "" để không lệch khi hydrate.
  const today = useSyncExternalStore(subscribeNothing, () => toISODate(new Date()), () => "");
  const [dateError, setDateError] = useState("");

  function changeCheckin(value: string) {
    setCheckin(value);
    setDateError("");
    if (value && checkout && checkout <= value) setCheckout(addDays(value, 1));
  }

  function changeCheckout(value: string) {
    setCheckout(value);
    setDateError("");
  }

  function closeGuestPicker(restoreFocus = false) {
    setGuestOpen(false);
    if (restoreFocus) window.setTimeout(() => guestTriggerRef.current?.focus(), 0);
  }

  useEffect(() => {
    if (!guestOpen) return;
    const container = guestRef.current;
    const picker = container?.querySelector<HTMLElement>("#guest-picker");
    const focusable = picker
      ? Array.from(
          picker.querySelectorAll<HTMLElement>(
            'button, select, input, textarea, a[href], [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => !element.hasAttribute("disabled"))
      : [];

    focusable[0]?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeGuestPicker(true);
        return;
      }
      if (event.key !== "Tab" || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function onPointerDown(event: PointerEvent) {
      if (container && !container.contains(event.target as Node)) closeGuestPicker(false);
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [guestOpen]);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const todayValue = today || toISODate(new Date());
    if (checkin && checkin < todayValue) {
      setDateError("Ngày nhận phòng không thể ở quá khứ. Vui lòng chọn từ hôm nay trở đi.");
      return;
    }
    if (checkout && !checkin) {
      setDateError("Vui lòng chọn ngày nhận phòng trước.");
      return;
    }
    if (checkin && checkout && checkout <= checkin) {
      setDateError("Ngày trả phòng phải sau ngày nhận phòng.");
      return;
    }
    setDateError("");
    const params = new URLSearchParams();
    if (destination) params.set("destination", destination);
    if (checkin) params.set("checkin", checkin);
    if (checkout) params.set("checkout", checkout);
    params.set("adults", String(adults));
    params.set("children", String(children));
    params.set("rooms", String(rooms));
    router.push(`/search?${params.toString()}`);
  }

  const compact = variant === "compact";

  return (
    <form
      onSubmit={submit}
      className={`grid gap-2 rounded-2xl border border-line bg-white p-2 ${
        compact
          ? "shadow-sm md:grid-cols-[1.4fr_1.15fr_1.15fr_1.6fr_auto]"
          : "shadow-2xl shadow-navy/10 md:grid-cols-[1.4fr_1.15fr_1.15fr_1.6fr_auto]"
      }`}
    >
      <Field icon="mapPin" label="Điểm đến">
        <select
          value={destination}
          onChange={(event) => setDestination(event.target.value)}
          className="w-full cursor-pointer bg-transparent text-sm font-semibold text-ink outline-none"
          aria-label="Điểm đến"
        >
          <option value="">Tất cả điểm đến</option>
          {destinations.map((item) => (
            <option key={item.slug} value={item.slug}>
              {item.name}
            </option>
          ))}
        </select>
      </Field>

      <Field icon="calendar" label="Nhận phòng">
        <input
          type="date"
          value={checkin}
          min={today || undefined}
          onChange={(event) => changeCheckin(event.target.value)}
          onClick={(event) => openPicker(event.currentTarget)}
          className="w-full cursor-pointer bg-transparent text-sm font-semibold text-ink outline-none [color-scheme:light]"
          aria-label="Ngày nhận phòng"
          data-testid="search-checkin"
        />
      </Field>

      <Field icon="calendarCheck" label="Trả phòng">
        <input
          type="date"
          value={checkout}
          min={checkin ? addDays(checkin, 1) : today ? addDays(today, 1) : undefined}
          onChange={(event) => changeCheckout(event.target.value)}
          onClick={(event) => openPicker(event.currentTarget)}
          className="w-full cursor-pointer bg-transparent text-sm font-semibold text-ink outline-none [color-scheme:light]"
          aria-label="Ngày trả phòng"
          data-testid="search-checkout"
        />
      </Field>

      <div ref={guestRef} className="relative min-w-0">
        <button
          ref={guestTriggerRef}
          type="button"
          onClick={() => setGuestOpen((value) => !value)}
          aria-expanded={guestOpen}
          aria-controls="guest-picker"
          aria-haspopup="dialog"
          className="flex h-full w-full items-center gap-2.5 rounded-xl border border-line/80 bg-white px-3 py-2 text-left"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sand text-teal-dark">
            <Icon name="users" size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="label mb-0.5!">Khách &amp; phòng</span>
            <span className="block truncate text-sm font-semibold leading-tight text-ink">
              {adults} người lớn · {children} trẻ em
            </span>
            <span className="block truncate text-xs font-semibold leading-tight text-muted">{rooms} phòng</span>
          </span>
          <Icon name="chevronDown" size={16} className={guestOpen ? "rotate-180 transition" : "transition"} />
        </button>

        {guestOpen ? (
          <div
            id="guest-picker"
            role="dialog"
            aria-label="Chọn số khách và phòng"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 min-w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-white p-4 text-ink shadow-2xl shadow-navy/15"
          >
            <div className="space-y-3">
              {[
                ["Người lớn", adults, setAdults, range(1, 50)],
                ["Trẻ em", children, setChildren, range(0, 20)],
                ["Phòng", rooms, setRooms, range(1, 50)],
              ].map(([label, value, setter, options]) => (
                <label key={label as string} className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold">{label as string}</span>
                  <select
                    value={value as number}
                    onChange={(event) => (setter as (value: number) => void)(Number(event.target.value))}
                    className="input w-24! py-1.5!"
                    aria-label={label as string}
                  >
                    {(options as number[]).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <button
              type="button"
              onClick={() => closeGuestPicker(true)}
              className="btn btn-primary btn-sm mt-4 w-full"
            >
              Xong
            </button>
          </div>
        ) : null}
      </div>

      <button type="submit" className="btn btn-primary h-full min-h-14 gap-2 md:px-7">
        <Icon name="search" size={18} />
        Tìm chỗ nghỉ
      </button>
      {dateError ? (
        <p role="alert" data-testid="search-date-error" className="px-2 text-sm font-semibold text-coral-dark md:col-span-full">
          {dateError}
        </p>
      ) : null}
    </form>
  );
}
