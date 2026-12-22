// Commission and payout cycles of report sections 2.2.4 and UC-14 as plain functions.
import { TransportError } from "../transport";

export class FinanceError extends TransportError {}

/** Platform commission on the value of room stays (BR-04). */
export const PROPERTY_COMMISSION_RATE = 0.1;
/** Platform commission on the value of completed rides. */
export const PARTNER_COMMISSION_RATE = 0.15;

const VN_OFFSET_MS = 7 * 3_600_000;
const CYCLE = /^(\d{4})-(\d{2})-W([1-5])$/;

export const commissionOf = (gross: number, rate: number) => Math.round(gross * rate);

/** A payout cycle is one week of a month: days 1-7 are W1, 8-14 W2, 15-21 W3, 22-28 W4, 29+ W5. */
export function cycleOfDate(isoDate: string) {
  const [year, month, day] = isoDate.split("-");
  return `${year}-${month}-W${Math.ceil(Number(day) / 7)}`;
}

export function isoDay(year: number, month: number, day: number) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** First and last day (inclusive, Vietnam dates) of a cycle, and the instant it ends. */
export function cycleRange(cycle: string) {
  const match = CYCLE.exec(cycle);
  if (!match) throw new FinanceError("invalid_cycle", 400);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const week = Number(match[3]);
  if (month < 1 || month > 12) throw new FinanceError("invalid_cycle", 400);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstDay = (week - 1) * 7 + 1;
  if (firstDay > daysInMonth) throw new FinanceError("invalid_cycle", 400);
  const lastDay = week === 5 ? daysInMonth : week * 7;
  const from = isoDay(year, month, firstDay);
  const to = isoDay(year, month, lastDay);
  // Midnight at the start of the next day in Vietnam (GMT+7).
  const endsAt = Date.UTC(year, month - 1, lastDay + 1) - VN_OFFSET_MS;
  const startsAt = Date.UTC(year, month - 1, firstDay) - VN_OFFSET_MS;
  return { cycle, from, to, startsAt: new Date(startsAt), endsAt: new Date(endsAt) };
}

/** "Tuần 3 · 15/12 – 21/12/2026" for a cycle id such as 2026-12-W3. */
export function cycleLabel(cycle: string) {
  const match = CYCLE.exec(cycle);
  if (!match) return cycle;
  try {
    const range = cycleRange(cycle);
    const dayMonth = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    return `Tuần ${match[3]} · ${dayMonth(range.from)} – ${dayMonth(range.to)}/${range.to.slice(0, 4)}`;
  } catch {
    return cycle;
  }
}

/** The cycle that contains a moment, in Vietnam time. */
export function cycleAt(moment: number) {
  return cycleOfDate(new Date(moment + VN_OFFSET_MS).toISOString().slice(0, 10));
}

/** The most recent cycles that have ended, newest first. */
export function endedCycles(now: number = Date.now(), count = 6) {
  const out: string[] = [];
  let day = new Date(now + VN_OFFSET_MS);
  const seen = new Set<string>();
  for (let step = 0; out.length < count && step < 200; step += 1) {
    const cycle = cycleAt(day.getTime() - VN_OFFSET_MS);
    if (!seen.has(cycle)) {
      seen.add(cycle);
      if (cycleRange(cycle).endsAt.getTime() <= now) out.push(cycle);
    }
    day = new Date(day.getTime() - 86_400_000);
  }
  return out;
}
