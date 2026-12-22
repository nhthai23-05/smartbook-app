"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { LIMITS } from "@/lib/search";
import { stayLimitError, todayISO } from "@/lib/format";
import type { SearchQuery } from "@/lib/types";
import { Icon, type IconName } from "./icons";
import { DateField, addDays, isoToParts, parseDate, type DateParts } from "./date-input";

type Destination = { slug: string; name: string };

type Props = {
  destinations: Destination[];
  initial?: Partial<SearchQuery>;
  variant?: "hero" | "compact";
};

type CounterKey = keyof typeof LIMITS;

function subscribeNothing() {
  return () => {};
}

/** Whole number inside the limits, or the message that explains what is wrong. */
function parseCount(text: string, key: CounterKey): { value: number } | { error: string } {
  const { min, max, noun } = LIMITS[key];
  if (text.trim() === "") return { error: `Vui lòng nhập số ${noun}.` };
  const value = Number(text);
  if (!Number.isInteger(value) || value < min) {
    return { error: min === 0 ? `Số ${noun} không hợp lệ.` : `Cần ít nhất ${min} ${noun}.` };
  }
  if (value > max) return { error: `Tối đa ${max} ${noun}.` };
  return { value };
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

/** A counter the guest can type into or step with the − and + buttons. */
function Counter({
  counter,
  label,
  text,
  onText,
  onBlur,
  showError,
}: {
  counter: CounterKey;
  label: string;
  text: string;
  onText: (text: string) => void;
  onBlur: () => void;
  showError: boolean;
}) {
  const { min, max } = LIMITS[counter];
  const parsed = parseCount(text, counter);
  const value = "value" in parsed ? parsed.value : null;
  const error = "error" in parsed ? parsed.error : null;
  const errorId = `guest-${counter}-error`;
  const step = (delta: number) => {
    const base = value ?? (delta > 0 ? min - 1 : max + 1);
    onText(String(Math.min(max, Math.max(min, base + delta))));
  };
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold">{label}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => step(-1)}
            disabled={value !== null && value <= min}
            aria-label={`Giảm số ${label.toLowerCase()}`}
            data-testid={`guest-${counter}-minus`}
            className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-white text-lg font-bold leading-none text-ink hover:border-teal disabled:cursor-not-allowed disabled:opacity-40"
          >
            −
          </button>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={text}
            onChange={(event) => onText(event.target.value.replace(/\D/g, "").slice(0, 2))}
            onBlur={onBlur}
            aria-label={label}
            aria-invalid={showError && Boolean(error)}
            aria-describedby={showError && error ? errorId : undefined}
            data-testid={`guest-${counter}`}
            className="input w-14! px-1! py-1.5! text-center font-bold"
          />
          <button
            type="button"
            onClick={() => step(1)}
            disabled={value !== null && value >= max}
            aria-label={`Tăng số ${label.toLowerCase()}`}
            data-testid={`guest-${counter}-plus`}
            className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-white text-lg font-bold leading-none text-ink hover:border-teal disabled:cursor-not-allowed disabled:opacity-40"
          >
            +
          </button>
        </div>
      </div>
      {showError && error ? (
        <p id={errorId} role="alert" className="mt-1 text-right text-xs font-semibold text-coral-dark">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function SearchBar({ destinations, initial, variant = "hero" }: Props) {
  const router = useRouter();
  const [destination, setDestination] = useState(initial?.destination ?? "");
  const [checkinParts, setCheckinParts] = useState<DateParts>(isoToParts(initial?.checkin));
  const [checkoutParts, setCheckoutParts] = useState<DateParts>(isoToParts(initial?.checkout));
  const [counts, setCounts] = useState({
    adults: String(initial?.adults ?? 2),
    children: String(initial?.children ?? 0),
    rooms: String(initial?.rooms ?? 1),
  });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [guestOpen, setGuestOpen] = useState(false);
  const guestRef = useRef<HTMLDivElement>(null);
  const guestTriggerRef = useRef<HTMLButtonElement>(null);
  // Ngày hôm nay theo giờ Việt Nam. Máy chủ trả "" để tránh lệch khi hydrate.
  const today = useSyncExternalStore(subscribeNothing, todayISO, () => "");

  const touch = (name: string) => setTouched((current) => ({ ...current, [name]: true }));
  const setCount = (key: CounterKey, text: string) => setCounts((current) => ({ ...current, [key]: text }));

  // --- dates
  const checkinParsed = parseDate(checkinParts);
  const checkoutParsed = parseDate(checkoutParts);
  const checkinIso = checkinParsed && "iso" in checkinParsed ? checkinParsed.iso : "";
  const checkoutIso = checkoutParsed && "iso" in checkoutParsed ? checkoutParsed.iso : "";
  let checkinError: string | null = null;
  if (checkinParsed && "error" in checkinParsed) checkinError = checkinParsed.error;
  else if (checkinIso && today && checkinIso < today) {
    checkinError = "Ngày nhận phòng không thể ở quá khứ. Vui lòng chọn từ hôm nay trở đi.";
  }
  let checkoutError: string | null = null;
  if (checkoutParsed && "error" in checkoutParsed) checkoutError = checkoutParsed.error;
  else if (checkoutIso && !checkinParts.d && !checkinParts.m && !checkinParts.y) checkoutError = "Vui lòng nhập ngày nhận phòng trước.";
  else if (checkoutIso && today && checkoutIso < today) checkoutError = "Ngày trả phòng không thể ở quá khứ.";
  else if (checkoutIso && checkinIso && checkoutIso <= checkinIso) {
    checkoutError = "Ngày trả phòng phải sau ngày nhận phòng.";
  }
  const limit = stayLimitError(checkinIso, checkoutIso, today);
  if (limit?.field === "checkin") checkinError = limit.message;
  if (limit?.field === "checkout") checkoutError = limit.message;

  function changeCheckin(parts: DateParts) {
    setCheckinParts(parts);
    const parsed = parseDate(parts);
    const next = parsed && "iso" in parsed ? parsed.iso : "";
    // Keep the stay valid: a check-out on or before the new check-in moves to the next day.
    if (next && checkoutIso && checkoutIso <= next) setCheckoutParts(isoToParts(addDays(next, 1)));
  }

  function pickCheckin(iso: string) {
    if (!iso) return;
    touch("checkin");
    changeCheckin(isoToParts(iso));
  }

  function pickCheckout(iso: string) {
    if (!iso) return;
    touch("checkout");
    setCheckoutParts(isoToParts(iso));
  }

  // --- guests and rooms
  const adultsParsed = parseCount(counts.adults, "adults");
  const childrenParsed = parseCount(counts.children, "children");
  const roomsParsed = parseCount(counts.rooms, "rooms");
  const countsValid = "value" in adultsParsed && "value" in childrenParsed && "value" in roomsParsed;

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

    (picker?.querySelector<HTMLElement>("input") ?? focusable[0])?.focus();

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
    setSubmitted(true);
    if (checkinError || checkoutError) return;
    if (!countsValid) {
      setGuestOpen(true);
      return;
    }
    const params = new URLSearchParams();
    if (destination) params.set("destination", destination);
    if (checkinIso) params.set("checkin", checkinIso);
    if (checkoutIso) params.set("checkout", checkoutIso);
    params.set("adults", String(adultsParsed.value));
    params.set("children", String(childrenParsed.value));
    params.set("rooms", String(roomsParsed.value));
    router.push(`/search?${params.toString()}`);
  }

  const compact = variant === "compact";
  const showCheckinError = Boolean(checkinError) && (submitted || touched.checkin);
  const showCheckoutError = Boolean(checkoutError) && (submitted || touched.checkout);
  const showCountErrors = submitted;
  const summary = (text: string, fallback: string) => (text.trim() === "" ? fallback : text);

  return (
    <form
      onSubmit={submit}
      noValidate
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

      <DateField
        icon="calendar"
        label="Nhận phòng"
        parts={checkinParts}
        onParts={changeCheckin}
        onBlur={() => touch("checkin")}
        iso={checkinIso}
        min={today || undefined}
        onPick={pickCheckin}
        invalid={showCheckinError}
        errorId="search-checkin-error"
        testId="search-checkin"
      />

      <DateField
        icon="calendarCheck"
        label="Trả phòng"
        parts={checkoutParts}
        onParts={setCheckoutParts}
        onBlur={() => touch("checkout")}
        iso={checkoutIso}
        min={checkinIso ? addDays(checkinIso, 1) : today ? addDays(today, 1) : undefined}
        onPick={pickCheckout}
        invalid={showCheckoutError}
        errorId="search-checkout-error"
        testId="search-checkout"
      />

      <div ref={guestRef} className="relative min-w-0">
        <button
          ref={guestTriggerRef}
          type="button"
          onClick={() => setGuestOpen((value) => !value)}
          aria-expanded={guestOpen}
          aria-controls="guest-picker"
          aria-haspopup="dialog"
          data-testid="guest-trigger"
          className={`flex h-full w-full items-center gap-2.5 rounded-xl border bg-white px-3 py-2 text-left ${
            submitted && !countsValid ? "border-coral-dark" : "border-line/80"
          }`}
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sand text-teal-dark">
            <Icon name="users" size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="label mb-0.5!">Khách &amp; phòng</span>
            <span className="block truncate text-sm font-semibold leading-tight text-ink">
              {summary(counts.adults, "–")} người lớn · {summary(counts.children, "–")} trẻ em
            </span>
            <span className="block truncate text-xs font-semibold leading-tight text-muted">
              {summary(counts.rooms, "–")} phòng
            </span>
          </span>
          <Icon name="chevronDown" size={16} className={guestOpen ? "rotate-180 transition" : "transition"} />
        </button>

        {guestOpen ? (
          <div
            id="guest-picker"
            role="dialog"
            aria-label="Chọn số khách và phòng"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 min-w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-white p-4 text-ink shadow-2xl shadow-navy/15"
          >
            <div className="space-y-3">
              <Counter
                counter="adults" label="Người lớn" text={counts.adults}
                onText={(text) => setCount("adults", text)} onBlur={() => touch("adults")}
                showError={showCountErrors || Boolean(touched.adults)}
              />
              <Counter
                counter="children" label="Trẻ em" text={counts.children}
                onText={(text) => setCount("children", text)} onBlur={() => touch("children")}
                showError={showCountErrors || Boolean(touched.children)}
              />
              <Counter
                counter="rooms" label="Phòng" text={counts.rooms}
                onText={(text) => setCount("rooms", text)} onBlur={() => touch("rooms")}
                showError={showCountErrors || Boolean(touched.rooms)}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setTouched((current) => ({ ...current, adults: true, children: true, rooms: true }));
                if (countsValid) closeGuestPicker(true);
              }}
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

      {showCheckinError ? (
        <p id="search-checkin-error" role="alert" data-testid="search-date-error" className="px-2 text-sm font-semibold text-coral-dark md:col-span-full">
          {checkinError}
        </p>
      ) : null}
      {showCheckoutError ? (
        <p id="search-checkout-error" role="alert" data-testid="search-checkout-error" className="px-2 text-sm font-semibold text-coral-dark md:col-span-full">
          {checkoutError}
        </p>
      ) : null}
    </form>
  );
}
