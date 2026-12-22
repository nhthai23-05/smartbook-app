import type { HotelType } from "./types";

const vndFormatter = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
  maximumFractionDigits: 0,
});

export function vnd(value: number) {
  return vndFormatter.format(value);
}

export function shortVnd(value: number) {
  return `${new Intl.NumberFormat("vi-VN").format(value)} ₫`;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "3,5 km", or "800 m" under one kilometre. */
export function formatKm(km: number) {
  if (km < 1) return `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m`;
  return `${km.toFixed(1).replace(".", ",")} km`;
}

/**
 * The distance is measured from the centre of the destination, not from the visitor, so say so:
 * "cách trung tâm 3,5 km" next to the destination name, or "cách trung tâm Đà Nẵng 3,5 km" on its own.
 */
export function distanceFromCenter(km: number, place?: string) {
  return `cách trung tâm ${place ? `${place} ` : ""}${formatKm(km)}`;
}

export function parseISODate(value: string) {
  const match = ISO_DATE.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export function isValidISODate(value: string) {
  return parseISODate(value) !== null;
}

// Fixed names instead of Intl's "weekday": Node and browsers ship different Vietnamese
// data ("Thứ 2" vs "Th 2"), which made server and client render different text.
const WEEKDAYS = ["CN", "Th 2", "Th 3", "Th 4", "Th 5", "Th 6", "Th 7"];

export function formatDate(value: string) {
  const date = parseISODate(value);
  if (!date) return "—";
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${WEEKDAYS[date.getUTCDay()]}, ${day}/${month}/${date.getUTCFullYear()}`;
}

/**
 * Credit line under a photo. Pictures we produced ourselves need no author or licence text,
 * while third-party photos keep theirs because the licence requires it.
 */
export function imageCredit(image?: { author?: string; license?: string }) {
  const author = image?.author?.trim();
  const license = image?.license?.trim();
  if (!author || /ImageGen/i.test(author) || /generated asset/i.test(license ?? "")) return "Ảnh minh họa";
  return `Ảnh minh họa: ${author}${license ? ` · ${license}` : ""}`;
}

/** Date and time in Vietnam, for pickups: "16/01/2027, 08:30". */
export function formatDateTime(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
    hour12: false, timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
}

const TRIP_LABELS: Record<string, string> = {
  REQUESTED: "Đang chờ đối tác nhận chuyến",
  ASSIGNED: "Đã có tài xế",
  DECLINED: "Đối tác không nhận được chuyến",
  NO_RESPONSE: "Đối tác chưa phản hồi",
  UNASSIGNED: "Đang tìm xe thay thế",
  COMPLETED: "Đã hoàn thành",
  CANCELLED: "Đã hủy",
};

export function tripStatusLabel(status: string | null | undefined) {
  return status ? (TRIP_LABELS[status] ?? status) : "Chờ thanh toán";
}

export function formatDateShort(value: string) {
  const date = parseISODate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(date);
}

export function vietnamLocalTime(ms: number) {
  return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 16);
}

export function todayISO() {
  return vietnamLocalTime(Date.now()).slice(0, 10);
}

export const MAX_NIGHTS = 30;
export const MAX_ADVANCE_DAYS = 730;

export function stayLimitError(checkin: string, checkout: string, today = todayISO()) {
  if (today && checkin > addDaysISO(today, MAX_ADVANCE_DAYS)) {
    return { field: "checkin", message: `Chỉ được đặt trước tối đa ${MAX_ADVANCE_DAYS} ngày.` };
  }
  if (nightsBetween(checkin, checkout) > MAX_NIGHTS) {
    return { field: "checkout", message: `Mỗi lần đặt tối đa ${MAX_NIGHTS} đêm.` };
  }
  return null;
}

export function addDaysISO(value: string, days: number) {
  const date = parseISODate(value);
  if (!date) return value;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function nightsBetween(checkIn: string, checkOut: string) {
  const start = parseISODate(checkIn)?.getTime();
  const end = parseISODate(checkOut)?.getTime();
  if (start === undefined || end === undefined || end <= start) return 0;
  return Math.round((end - start) / 86_400_000);
}

export function scoreLabel(score: number) {
  if (score >= 9.5) return "Xuất sắc";
  if (score >= 9) return "Tuyệt hảo";
  if (score >= 8.5) return "Tuyệt vời";
  if (score >= 8) return "Rất tốt";
  if (score >= 7) return "Tốt";
  if (score >= 6) return "Dễ chịu";
  return "Trung bình";
}

export const hotelTypeLabels: Record<HotelType, string> = {
  hotel: "Khách sạn",
  resort: "Resort",
  apartment: "Căn hộ",
  villa: "Biệt thự",
  homestay: "Homestay",
  hostel: "Hostel",
};

export function typeLabel(type: HotelType) {
  return hotelTypeLabels[type] ?? type;
}

export function statusLabel(status: string) {
  const labels: Record<string, string> = {
    pending: "Chờ xác nhận",
    pending_payment: "Chờ thanh toán",
    confirmed: "Đã xác nhận",
    partially_cancelled: "Hủy một phần",
    cancelled: "Đã hủy",
    expired: "Hết hạn giữ phòng",
    unfulfillable: "Không còn phòng",
    completed: "Hoàn tất",
    draft: "Bản nháp",
    in_review: "Chờ duyệt",
    live: "Đang hoạt động",
    paused: "Tạm dừng",
  };
  return labels[status] ?? status;
}

export function statusTone(status: string) {
  const tones: Record<string, string> = {
    pending: "chip-gold",
    pending_payment: "chip-gold",
    confirmed: "chip-teal",
    partially_cancelled: "chip-gold",
    cancelled: "chip-coral",
    expired: "chip",
    unfulfillable: "chip-coral",
    completed: "chip",
    draft: "chip",
    in_review: "chip-gold",
    live: "chip-teal",
    paused: "chip-coral",
  };
  return tones[status] ?? "chip";
}
