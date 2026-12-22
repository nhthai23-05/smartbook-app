"use client";

import { useRef, useState, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon, type IconName } from "./icons";

// Dates are typed as DD / MM / YYYY in three boxes (or picked from a calendar) everywhere in the app:
// the search bar, the reports, the front desk, allotments and the ride form.

export function pad(value: number) {
  return String(value).padStart(2, "0");
}

export function toISODate(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(iso: string, days: number) {
  const [year, month, day] = iso.split("-").map(Number);
  return toISODate(new Date(year, month - 1, day + days));
}


// A date is kept as three separate parts, so editing the day never moves the month or the year.
export type DateParts = { d: string; m: string; y: string };
export const NO_DATE: DateParts = { d: "", m: "", y: "" };

/** "2027-01-16" -> { d: "16", m: "01", y: "2027" }; anything else is an empty date. */
export function isoToParts(iso: string | undefined): DateParts {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return NO_DATE;
  const [y, m, d] = iso.split("-");
  return { d, m, y };
}

export type ParsedDate = { iso: string } | { error: string } | null;

/** Reads the parts as DD/MM/YYYY; null when all are empty, an error message when not a real date. */
export function parseDate({ d, m, y }: DateParts): ParsedDate {
  if (!d && !m && !y) return null;
  if (!d || !m || y.length !== 4) return { error: "Nhập đủ ngày, tháng, năm theo định dạng DD/MM/YYYY, ví dụ 25/12/2026." };
  const [day, month, year] = [Number(d), Number(m), Number(y)];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return { error: "Ngày này không tồn tại. Vui lòng kiểm tra lại." };
  }
  return { iso: `${y}-${pad(month)}-${pad(day)}` };
}


export function openPicker(input: HTMLInputElement | null) {
  if (!input) return;
  try {
    input.showPicker?.();
  } catch {
    // Trình duyệt không cho mở lịch tự động; người dùng vẫn gõ ngày trực tiếp được.
  }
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
export function DateField({
  icon,
  label,
  parts,
  onParts,
  onBlur,
  iso,
  min,
  max,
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
  max?: string;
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
        max={max}
        value={iso}
        onChange={(event) => onPick(event.target.value)}
        className="pointer-events-none absolute inset-0 h-full w-full opacity-0 [color-scheme:light]"
      />
    </div>
  );
}


/** "2027-01-16" -> "16/01/2027". */
function toText(iso: string) {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

/**
 * A date field for forms: the three boxes of the search bar plus a hidden input that carries the ISO
 * date (YYYY-MM-DD) for a plain form post and for tests. onChange gets the ISO date, or "" while the
 * date is empty or incomplete.
 */
export function DateInput({
  label,
  testId,
  value,
  defaultValue,
  onChange,
  name,
  min,
  max,
  required = false,
  hideRangeError = false,
  icon = "calendar",
  className = "",
}: {
  label: string;
  testId: string;
  /** Controlled value (ISO). Leave out to let the field keep its own state, starting from defaultValue. */
  value?: string;
  defaultValue?: string;
  onChange?: (iso: string) => void;
  /** Name of the hidden input, for forms that post the date. */
  name?: string;
  min?: string;
  max?: string;
  required?: boolean;
  /** The caller explains dates outside min and max itself. */
  hideRangeError?: boolean;
  icon?: IconName;
  className?: string;
}) {
  const [parts, setParts] = useState<DateParts>(() => isoToParts(value ?? defaultValue));
  const [previous, setPrevious] = useState(value);
  const [touched, setTouched] = useState(false);
  const parsed = parseDate(parts);
  const iso = parsed && "iso" in parsed ? parsed.iso : "";

  // A new value from the parent (for example a date the program picked) replaces what is shown.
  if (value !== undefined && value !== previous) {
    setPrevious(value);
    if (value !== iso) setParts(isoToParts(value));
  }

  function change(next: DateParts) {
    setParts(next);
    const result = parseDate(next);
    onChange?.(result && "iso" in result ? result.iso : "");
  }

  let error: string | null = null;
  if (parsed && "error" in parsed) error = parsed.error;
  else if (!iso && required) error = "Vui lòng nhập ngày.";
  else if (!hideRangeError && iso && min && iso < min) error = `Ngày phải từ ${toText(min)} trở đi.`;
  else if (!hideRangeError && iso && max && iso > max) error = `Ngày không được sau ${toText(max)}.`;
  const shown = touched ? error : null;
  const errorId = `${testId}-error`;

  return (
    <div className={className}>
      <DateField
        icon={icon}
        label={label}
        parts={parts}
        onParts={change}
        onBlur={() => setTouched(true)}
        iso={iso}
        min={min}
        max={max}
        onPick={(picked) => {
          if (!picked) return;
          setTouched(true);
          change(isoToParts(picked));
        }}
        invalid={Boolean(shown)}
        errorId={errorId}
        testId={testId}
      />
      <input type="hidden" name={name} value={iso} min={min} max={max} data-testid={testId} readOnly />
      {shown ? (
        <p id={errorId} role="alert" className="mt-1 text-xs font-semibold text-coral-dark" data-testid={`${testId}-error`}>
          {shown}
        </p>
      ) : null}
    </div>
  );
}
