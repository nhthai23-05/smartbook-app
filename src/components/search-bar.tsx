"use client";

import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { SearchQuery } from "@/lib/types";
import { Icon, type IconName } from "./icons";

type Destination = { slug: string; name: string };

type Props = {
  destinations: Destination[];
  initial?: Partial<SearchQuery>;
  variant?: "hero" | "compact";
};

// Limits of the three counters in the guest picker.
const LIMITS = {
  adults: { min: 1, max: 50, noun: "người lớn" },
  children: { min: 0, max: 20, noun: "trẻ em" },
  rooms: { min: 1, max: 50, noun: "phòng" },
} as const;

type CounterKey = keyof typeof LIMITS;

function subscribeNothing() {
  return () => {};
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

// A date is kept as three separate parts, so editing the day never moves the month or the year.
type DateParts = { d: string; m: string; y: string };
const NO_DATE: DateParts = { d: "", m: "", y: "" };

/** "2027-01-16" -> { d: "16", m: "01", y: "2027" }; anything else is an empty date. */
function isoToParts(iso: string | undefined): DateParts {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return NO_DATE;
  const [y, m, d] = iso.split("-");
  return { d, m, y };
}

type ParsedDate = { iso: string } | { error: string } | null;

/** Reads the parts as DD/MM/YYYY; null when all are empty, an error message when not a real date. */
function parseDate({ d, m, y }: DateParts): ParsedDate {
  if (!d && !m && !y) return null;
  if (!d || !m || y.length !== 4) return { error: "Nhập đủ ngày, tháng, năm theo định dạng DD/MM/YYYY, ví dụ 25/12/2026." };
  const [day, month, year] = [Number(d), Number(m), Number(y)];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return { error: "Ngày này không tồn tại. Vui lòng kiểm tra lại." };
  }
  return { iso: `${y}-${pad(month)}-${pad(day)}` };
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

function openPicker(input: HTMLInputElement | null) {
  if (!input) return;
  try {
    input.showPicker?.();
  } catch {
    // Trình duyệt không cho mở lịch tự động; người dùng vẫn gõ ngày trực tiếp được.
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

const DATE_SEGMENTS = [
  { key: "d", label: "ngày", max: 2, placeholder: "DD", width: "w-[2.1ch]" },
  { key: "m", label: "tháng", max: 2, placeholder: "MM", width: "w-[2.3ch]" },
  { key: "y", label: "năm", max: 4, placeholder: "YYYY", width: "w-[4.4ch]" },
] as const;

/**
 * A date typed as DD / MM / YYYY in three boxes with the slashes always showing, so deleting the
 * day leaves the month and year where they are. A calendar fills all three when the guest prefers to click.
 */
function DateField({
  icon,
  label,
  parts,
  onParts,
  onBlur,
  iso,
  min,
  onPick,
  invalid,
  errorId,
  testId,
}: {
  icon: IconName;
  label: string;
  parts: DateParts;
  onParts: (parts: DateParts) => void;
  onBlur: () => void;
  iso: string;
  min?: string;
  onPick: (iso: string) => void;
  invalid: boolean;
  errorId: string;
  testId: string;
}) {
  const pickerRef = useRef<HTMLInputElement>(null);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);

  function focusBox(index: number, atEnd = true) {
    const box = boxes.current[index];
    if (!box) return;
    box.focus();
    const position = atEnd ? box.value.length : 0;
    box.setSelectionRange(position, position);
  }

  function change(index: number, raw: string) {
    const segment = DATE_SEGMENTS[index];
    let next = raw.replace(/\D/g, "").slice(0, segment.max);
    // A first digit that can only be a single-digit day or month (4–9, or 2–9) fills the box and moves on.
    const lone = index === 0 ? /^[4-9]$/ : index === 1 ? /^[2-9]$/ : null;
    if (lone?.test(next)) next = `0${next}`;
    onParts({ ...parts, [segment.key]: next });
    if (index < 2 && next.length === segment.max) focusBox(index + 1, false);
  }

  function keyDown(index: number, event: ReactKeyboardEvent<HTMLInputElement>) {
    const box = event.currentTarget;
    const atStart = box.selectionStart === 0 && box.selectionEnd === 0;
    const atEnd = box.selectionStart === box.value.length && box.selectionEnd === box.value.length;
    if (event.key === "/" || event.key === "." || event.key === "-") {
      // Typing the separator moves on; a single digit gets its leading zero.
      event.preventDefault();
      const segment = DATE_SEGMENTS[index];
      if (index < 2) {
        if (box.value.length === 1) onParts({ ...parts, [segment.key]: `0${box.value}` });
        focusBox(index + 1, false);
      }
    } else if (event.key === "Backspace" && box.value === "" && index > 0) {
      event.preventDefault();
      focusBox(index - 1);
    } else if (event.key === "ArrowLeft" && atStart && index > 0) {
      event.preventDefault();
      focusBox(index - 1);
    } else if (event.key === "ArrowRight" && atEnd && index < 2) {
      event.preventDefault();
      focusBox(index + 1, false);
    }
  }

  function paste(event: ReactClipboardEvent<HTMLInputElement>) {
    const digits = event.clipboardData.getData("text").replace(/\D/g, "");
    if (digits.length !== 8) return;
    event.preventDefault();
    onParts({ d: digits.slice(0, 2), m: digits.slice(2, 4), y: digits.slice(4) });
    focusBox(2);
  }

  return (
    <div
      className={`relative flex min-w-0 items-center gap-2.5 rounded-xl border bg-white px-3 py-2 ${
        invalid ? "border-coral-dark" : "border-line/80"
      }`}
      onBlur={(event) => {
        // Only when the focus leaves the whole date, not when it moves between its three boxes.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onBlur();
      }}
    >
      <button
        type="button"
        onClick={() => openPicker(pickerRef.current)}
        aria-label={`Mở lịch chọn ${label.toLowerCase()}`}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sand text-teal-dark"
      >
        <Icon name={icon} size={17} />
      </button>
      <div className="min-w-0 flex-1" role="group" aria-label={`${label} (DD/MM/YYYY)`}>
        <span className="label mb-0.5!">{label}</span>
        <div className="flex items-center text-sm font-semibold text-ink">
          {DATE_SEGMENTS.map((segment, index) => (
            <span key={segment.key} className="flex items-center">
              {index > 0 ? <span className="px-0.5 text-muted" aria-hidden="true">/</span> : null}
              <input
                ref={(element) => {
                  boxes.current[index] = element;
                }}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={segment.max}
                placeholder={segment.placeholder}
                value={parts[segment.key]}
                onChange={(event) => change(index, event.target.value)}
                onKeyDown={(event) => keyDown(index, event)}
                onPaste={index === 0 ? paste : undefined}
                onFocus={(event) => event.currentTarget.select()}
                aria-label={`${label}: ${segment.label}`}
                aria-invalid={invalid}
                aria-describedby={invalid ? errorId : undefined}
                data-testid={`${testId}-${segment.key === "d" ? "day" : segment.key === "m" ? "month" : "year"}`}
                className={`${segment.width} bg-transparent text-center outline-none placeholder:font-normal placeholder:text-muted/70`}
              />
            </span>
          ))}
        </div>
      </div>
      <button
        type="button"
        onClick={() => openPicker(pickerRef.current)}
        aria-label={`Mở lịch chọn ${label.toLowerCase()}`}
        tabIndex={-1}
        className="shrink-0 text-muted hover:text-teal-dark"
      >
        <Icon name="chevronDown" size={16} />
      </button>
      {/* The browser's own calendar; it only supplies the date, the three boxes above are the ones the guest edits. */}
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        min={min}
        value={iso}
        onChange={(event) => onPick(event.target.value)}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0 [color-scheme:light]"
      />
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
  // Ngày hôm nay theo giờ máy người dùng; phía máy chủ trả "" để không lệch khi hydrate.
  const today = useSyncExternalStore(subscribeNothing, () => toISODate(new Date()), () => "");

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
