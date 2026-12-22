import type { ReactNode } from "react";
import type { Period } from "@/lib/reports";
import { DateInput } from "./date-input";

/** "2027-01-16" -> "16/01/2027". */
const dmy = (iso: string) => iso.split("-").reverse().join("/");

export type Stat = { label: string; value: string | number; sub?: string; testId?: string };

/** The period selector shared by the three reports (UC-13 step 2). */
export function PeriodForm({ period }: { period: Period }) {
  return (
    <form method="get" className="card flex flex-wrap items-start gap-3 p-4" data-testid="period-form">
      <DateInput label="Từ ngày" name="from" defaultValue={period.from} testId="report-from" className="w-56" icon="calendar" />
      <DateInput label="Đến ngày" name="to" defaultValue={period.to} testId="report-to" className="w-56" icon="calendarCheck" />
      <button type="submit" className="btn btn-primary btn-sm mt-3">Xem báo cáo</button>
      <p className="mt-4 text-xs text-muted">{period.days} ngày, tối đa 366 ngày.</p>
    </form>
  );
}

export function ReportView({
  title, intro, period, empty, stats, children,
}: { title: string; intro: string; period: Period; empty: boolean; stats: Stat[]; children?: ReactNode }) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold">{title}</h1>
        <p className="mt-1 text-sm text-muted">{intro}</p>
      </div>
      <PeriodForm period={period} />
      {empty ? (
        <p className="card p-8 text-center text-sm text-muted" data-testid="report-empty">
          Chưa có dữ liệu trong khoảng {dmy(period.from)} đến {dmy(period.to)}.
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="report-stats">
        {stats.map((stat) => (
          <div key={stat.label} className="card p-4" data-testid={stat.testId}>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{stat.label}</p>
            <p className="mt-1 font-display text-2xl font-extrabold">{stat.value}</p>
            {stat.sub ? <p className="mt-0.5 text-xs text-muted">{stat.sub}</p> : null}
          </div>
        ))}
      </div>
      {empty ? null : children}
    </div>
  );
}
