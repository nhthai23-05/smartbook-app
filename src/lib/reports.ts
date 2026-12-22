import "server-only";
import { dbQuery } from "./db";
import { addDaysISO, isValidISODate, todayISO } from "./format";

/** UC-13: reports for a host, a partner and the admin over a chosen period. */

const MAX_DAYS = 366;
const ON_TIME_GRACE_MS = 15 * 60_000;
const VN = "Asia/Ho_Chi_Minh";

export type Period = { from: string; to: string; days: number };

/** Both ends included. A missing or invalid range is the last 30 days; a long one is cut to a year. */
export function resolvePeriod(from?: string, to?: string, today = todayISO()): Period {
  let end = to && isValidISODate(to) ? to : today;
  let start = from && isValidISODate(from) ? from : addDaysISO(end, -29);
  if (start > end) [start, end] = [end, start];
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  if (days > MAX_DAYS) start = addDaysISO(end, -(MAX_DAYS - 1));
  return { from: start, to: end, days: Math.min(days, MAX_DAYS) };
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);


export type HostReport = {
  period: Period;
  empty: boolean;
  properties: number;
  revenue: number;
  bookings: number;
  cancelled: number;
  cancellationRate: number;
  bookedRoomNights: number;
  availableRoomNights: number;
  occupancy: number;
  doubleBookings: number;
  byProperty: { name: string; revenue: number; bookings: number }[];
  paidOut: number;
};

/** Revenue, occupancy and cancellation rate of the host's own properties (UC-13). */
export async function hostReport(hostId: string, period: Period): Promise<HostReport> {
  const hotels = await dbQuery<{ id: string; name: string }>(
    `select h.id, h.name from host_properties hp join hotels h on h.id = hp.hotel_id where hp.host_id = $1`,
    [hostId],
  );
  const ids = hotels.map((hotel) => hotel.id);
  const blank: HostReport = {
    period, empty: true, properties: hotels.length, revenue: 0, bookings: 0, cancelled: 0, cancellationRate: 0,
    bookedRoomNights: 0, availableRoomNights: 0, occupancy: 0, doubleBookings: 0, byProperty: [], paidOut: 0,
  };
  if (!ids.length) return blank;

  // Stays that start in the period; pending, expired and moved items never counted as sales.
  const items = await dbQuery<{ hotel_id: string; status: string; value: number }>(
    `select rt.hotel_id,
            case when bool_and(i.status = 'CANCELLED') then 'CANCELLED' else 'SOLD' end as status,
            sum(i.line_total + i.tax_total - i.refund_total)
              filter (where i.status <> 'CANCELLED')::float8 as value
     from booking_items i
     join room_types rt on rt.id = i.room_type_id
     where i.item_type = 'ROOM' and rt.hotel_id = any($1::uuid[])
       and i.status in ('CONFIRMED', 'COMPLETED', 'CANCELLED')
       and i.check_in between $2::date and $3::date
     group by rt.hotel_id, i.booking_id`,
    [ids, period.from, period.to],
  );
  const sold = items.filter((item) => item.status !== "CANCELLED");
  const cancelled = items.length - sold.length;
  const revenue = sold.reduce((sum, item) => sum + item.value, 0);

  const nights = await dbQuery<{ booked: number; available: number }>(
    `with days as (select d::date as day from generate_series($2::date, $3::date, interval '1 day') d)
     select coalesce(sum((select coalesce(sum(i.quantity), 0)
                          from booking_items i
                          where i.room_type_id = rt.id and i.item_type = 'ROOM'
                            and i.status in ('CONFIRMED', 'COMPLETED')
                            and i.check_in <= days.day and i.check_out > days.day)), 0)::int as booked,
            coalesce(sum(case when cd.available is false then 0 else coalesce(cd.inventory, rt.rooms_left) end), 0)::int as available
     from days
     cross join room_types rt
     left join calendar_days cd on cd.room_type_id = rt.id and cd.date = days.day
     where rt.hotel_id = any($1::uuid[])`,
    [ids, period.from, period.to],
  );
  const booked = nights[0]?.booked ?? 0;
  const available = nights[0]?.available ?? 0;

  const doubles = await dbQuery<{ n: number }>(
    `select count(*)::int as n from incidents
     where kind = 'DOUBLE_BOOKED' and hotel_id = any($1::uuid[])
       and (created_at at time zone '${VN}')::date between $2::date and $3::date`,
    [ids, period.from, period.to],
  );
  const paid = await dbQuery<{ net: number }>(
    `select coalesce(sum(net_amount), 0)::float8 as net from payouts
     where status = 'PAID' and hotel_id = any($1::uuid[])`,
    [ids],
  );

  const names = new Map(hotels.map((hotel) => [hotel.id, hotel.name]));
  const perHotel = new Map<string, { revenue: number; bookings: number }>();
  for (const item of sold) {
    const row = perHotel.get(item.hotel_id) ?? { revenue: 0, bookings: 0 };
    row.revenue += item.value;
    row.bookings += 1;
    perHotel.set(item.hotel_id, row);
  }

  return {
    period,
    empty: items.length === 0 && (doubles[0]?.n ?? 0) === 0,
    properties: hotels.length,
    revenue,
    bookings: sold.length,
    cancelled,
    cancellationRate: pct(cancelled, items.length),
    bookedRoomNights: booked,
    availableRoomNights: available,
    occupancy: pct(booked, available),
    doubleBookings: doubles[0]?.n ?? 0,
    byProperty: [...perHotel.entries()]
      .map(([id, row]) => ({ name: names.get(id) ?? "—", ...row }))
      .sort((a, b) => b.revenue - a.revenue),
    paidOut: paid[0]?.net ?? 0,
  };
}

export type PartnerReport = {
  period: Period;
  empty: boolean;
  rides: number;
  completed: number;
  declined: number;
  cancelled: number;
  onTime: number;
  onTimeRate: number;
  complaints: number;
  openComplaints: number;
  violations: number;
  revenue: number;
  paidOut: number;
};

/** Rides, on-time pickup rate and complaints of one partner (UC-13). */
export async function partnerReport(partnerId: string, period: Period): Promise<PartnerReport> {
  const trips = await dbQuery<{ status: string; pickup_time: Date; arrived_at: Date | null; value: number }>(
    `select t.status, t.pickup_time, t.arrived_at, (i.line_total - i.refund_total)::int as value
     from trips t join booking_items i on i.id = t.item_id
     where t.partner_id = $1
       and (t.pickup_time at time zone '${VN}')::date between $2::date and $3::date`,
    [partnerId, period.from, period.to],
  );
  const completed = trips.filter((trip) => trip.status === "COMPLETED");
  const onTime = completed.filter(
    (trip) => trip.arrived_at && new Date(trip.arrived_at).getTime() <= new Date(trip.pickup_time).getTime() + ON_TIME_GRACE_MS,
  );
  const issues = await dbQuery<{ total: number; open: number }>(
    `select count(*)::int as total, count(*) filter (where c.status in ('OPEN', 'VERIFIED'))::int as open
     from incidents c join trips t on t.id = c.trip_id
     where c.kind = 'TRANSPORT' and t.partner_id = $1
       and (c.created_at at time zone '${VN}')::date between $2::date and $3::date`,
    [partnerId, period.from, period.to],
  );
  const partner = await dbQuery<{ violation_count: number }>("select violation_count from partners where id = $1", [partnerId]);
  const paid = await dbQuery<{ net: number }>(
    "select coalesce(sum(net_amount), 0)::float8 as net from payouts where status = 'PAID' and partner_id = $1",
    [partnerId],
  );
  return {
    period,
    empty: trips.length === 0 && (issues[0]?.total ?? 0) === 0,
    rides: trips.length,
    completed: completed.length,
    declined: trips.filter((trip) => trip.status === "DECLINED" || trip.status === "NO_RESPONSE").length,
    cancelled: trips.filter((trip) => trip.status === "CANCELLED").length,
    onTime: onTime.length,
    onTimeRate: pct(onTime.length, completed.length),
    complaints: issues[0]?.total ?? 0,
    openComplaints: issues[0]?.open ?? 0,
    violations: partner[0]?.violation_count ?? 0,
    revenue: completed.reduce((sum, trip) => sum + trip.value, 0),
    paidOut: paid[0]?.net ?? 0,
  };
}

export type AdminReport = {
  period: Period;
  empty: boolean;
  bookings: number;
  confirmed: number;
  cancelled: number;
  grossValue: number;
  refunded: number;
  commission: number;
  paidOut: number;
  incidentsByType: { type: string; count: number }[];
  incidentsOpen: number;
  incidentsOverdue: number;
  fundSpend: number;
  penalties: number;
};

/** Platform bookings, commission and incidents for the admin (UC-13). */
export async function adminReport(period: Period): Promise<AdminReport> {
  const range = [period.from, period.to];
  const bookings = await dbQuery<{ total: number; confirmed: number; cancelled: number; gross: number; refunded: number }>(
    `select count(*)::int as total,
            count(*) filter (where status in ('confirmed', 'partially_cancelled', 'completed'))::int as confirmed,
            count(*) filter (where status = 'cancelled')::int as cancelled,
            coalesce(sum(total) filter (where status in ('confirmed', 'partially_cancelled', 'completed')), 0)::float8 as gross,
            0 as refunded
     from bookings
     where status not in ('pending_payment', 'expired')
       and (created_at at time zone '${VN}')::date between $1::date and $2::date`,
    range,
  );
  const refunds = await dbQuery<{ amount: number }>(
    `select coalesce(sum(amount), 0)::float8 as amount from refunds
     where status = 'SUCCESS' and (created_at at time zone '${VN}')::date between $1::date and $2::date`,
    range,
  );
  const money = await dbQuery<{ commission: number; net: number }>(
    `select coalesce(sum(p.commission), 0)::float8 as commission,
            coalesce(sum(p.net_amount), 0)::float8 as net
     from payouts p join payout_batches b on b.id = p.batch_id
     where p.status = 'PAID' and (b.approved_at at time zone '${VN}')::date between $1::date and $2::date`,
    range,
  );
  const incidents = await dbQuery<{ type: string; count: number }>(
    `select type, count(*)::int as count from incidents
     where (created_at at time zone '${VN}')::date between $1::date and $2::date
     group by type order by count desc, type`,
    range,
  );
  const state = await dbQuery<{ open: number; overdue: number; fund: number; penalties: number }>(
    `select count(*) filter (where status in ('OPEN', 'VERIFIED'))::int as open,
            count(*) filter (where status in ('OPEN', 'VERIFIED') and due_at < now())::int as overdue,
            coalesce(sum(cost_amount) filter (where cost_bearer = 'FUND'), 0)::float8 as fund,
            coalesce(sum(penalty), 0)::float8 as penalties
     from incidents
     where (created_at at time zone '${VN}')::date between $1::date and $2::date`,
    range,
  );
  const b = bookings[0];
  return {
    period,
    empty: (b?.total ?? 0) === 0 && incidents.length === 0 && (money[0]?.net ?? 0) === 0,
    bookings: b?.total ?? 0,
    confirmed: b?.confirmed ?? 0,
    cancelled: b?.cancelled ?? 0,
    grossValue: b?.gross ?? 0,
    refunded: refunds[0]?.amount ?? 0,
    commission: money[0]?.commission ?? 0,
    paidOut: money[0]?.net ?? 0,
    incidentsByType: incidents,
    incidentsOpen: state[0]?.open ?? 0,
    incidentsOverdue: state[0]?.overdue ?? 0,
    fundSpend: state[0]?.fund ?? 0,
    penalties: state[0]?.penalties ?? 0,
  };
}
