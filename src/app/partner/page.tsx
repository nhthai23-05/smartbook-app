import { PartnerTripActions } from "@/components/partner-trip-actions";
import { requireRole } from "@/lib/auth-server";
import { formatDateTime, tripStatusLabel, vnd } from "@/lib/format";
import { rideRoute } from "@/lib/ride-place";
import { getPartnerOfUser, loadFleet } from "@/lib/transport/admin";
import { listPartnerTrips } from "@/lib/transport/trips";

export const metadata = { title: "Partner Center" };
export const dynamic = "force-dynamic";

const TONE: Record<string, string> = {
  REQUESTED: "chip-gold",
  ASSIGNED: "chip-teal",
  COMPLETED: "chip-teal",
  DECLINED: "chip-coral",
  NO_RESPONSE: "chip-coral",
  UNASSIGNED: "chip-gold",
  CANCELLED: "chip",
};

export default async function PartnerTripsPage() {
  const user = await requireRole("partner", "/partner");
  const partner = await getPartnerOfUser(user.id);
  if (!partner) {
    return (
      <div className="card p-6">
        <h1 className="font-display text-xl font-extrabold">Tài khoản chưa gắn với đối tác</h1>
        <p className="mt-2 text-sm text-muted">Liên hệ quản trị viên SmartBook để được gán vào công ty vận chuyển.</p>
      </div>
    );
  }
  const [trips, fleet] = await Promise.all([listPartnerTrips(partner.id), loadFleet(partner.id)]);
  const vehicles = fleet.vehicles.map((v) => ({ id: v.id, label: `${v.plateNumber} · ${v.vehicleType} (${v.capacity} chỗ)` }));
  const drivers = fleet.drivers.map((d) => ({ id: d.id, label: `${d.name} · ${d.phone}` }));
  const waiting = trips.filter((trip) => trip.status === "REQUESTED" || trip.status === "UNASSIGNED");
  const completed = trips.filter((trip) => trip.status === "COMPLETED");
  const onTime = completed.filter((trip) => trip.arrivedAt && new Date(trip.arrivedAt) <= new Date(new Date(trip.pickupTime).getTime() + 15 * 60_000));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-extrabold">{partner.name}</h1>
        <p className="mt-1 text-sm text-muted">
          {partner.status === "ACTIVE" ? "Đang hoạt động" : partner.status === "TERMINATED" ? "Đã chấm dứt hợp tác" : "Chưa kích hoạt"}
          {" · "}phản hồi trong {partner.slaResponseMinutes} phút sau khi nhận yêu cầu · vi phạm {partner.violationCount}/3
        </p>
      </div>

      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <dt className="text-xs font-bold uppercase tracking-wide text-muted">Chờ nhận chuyến</dt>
          <dd className="mt-1 text-2xl font-extrabold" data-testid="stat-waiting">{waiting.length}</dd>
        </div>
        <div className="card p-4">
          <dt className="text-xs font-bold uppercase tracking-wide text-muted">Đã hoàn thành</dt>
          <dd className="mt-1 text-2xl font-extrabold">{completed.length}</dd>
        </div>
        <div className="card p-4">
          <dt className="text-xs font-bold uppercase tracking-wide text-muted">Đúng giờ</dt>
          <dd className="mt-1 text-2xl font-extrabold">{completed.length ? `${Math.round((onTime.length / completed.length) * 100)}%` : "—"}</dd>
        </div>
      </dl>

      {trips.length === 0 ? (
        <div className="card p-6 text-sm text-muted">Chưa có chuyến nào. Chuyến mới xuất hiện sau khi khách thanh toán.</div>
      ) : (
        <ul className="space-y-3" data-testid="trip-list">
          {trips.map((trip) => (
            <li key={trip.id} className="card p-4" data-testid="trip-card" data-status={trip.status}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-bold">{rideRoute(trip, trip.hotelName)}</p>
                  {trip.pickupAddress ? <p className="mt-0.5 text-xs font-semibold text-teal-dark" data-testid="trip-address">Địa chỉ khách nhập: {trip.pickupAddress}</p> : null}
                  <p className="mt-0.5 text-xs text-muted">
                    Đón {formatDateTime(trip.pickupTime)}
                    {trip.landingTime ? ` · hạ cánh ${formatDateTime(trip.landingTime)}` : ""} · {trip.vehicleType} · {trip.passengers} khách · {trip.luggage} hành lý
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {trip.bookingCode} · {trip.hotelName} · {trip.guestName}{trip.guestPhone ? ` · ${trip.guestPhone}` : ""}
                  </p>
                </div>
                <div className="text-right">
                  <span className={`chip ${TONE[trip.status] ?? "chip"}`}>{tripStatusLabel(trip.status)}</span>
                  <p className="mt-1 text-sm font-bold">{vnd(trip.price)}</p>
                </div>
              </div>
              {trip.status === "REQUESTED" ? (
                <p className="mt-2 text-xs font-semibold text-coral-dark">
                  Cần phản hồi trước {formatDateTime(trip.responseDeadline)}
                </p>
              ) : null}
              {trip.plateNumber ? (
                <p className="mt-2 text-xs">Xe {trip.plateNumber} · {trip.driverName} · {trip.driverPhone}</p>
              ) : null}
              <PartnerTripActions
                tripId={trip.id}
                status={trip.status}
                vehicleId={trip.vehicleId}
                driverId={trip.driverId}
                vehicles={vehicles}
                drivers={drivers}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
