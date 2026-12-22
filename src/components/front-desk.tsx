"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FrontDeskOverview } from "@/lib/frontdesk";
import { formatDate, formatDateShort, formatDateTime } from "@/lib/format";
import { DateInput } from "./date-input";

type Blocker = { bookingId: string; code: string | null; guestName: string | null; expiresAt: string; releasable: boolean };
type Block = { reason: "sold_out" | "releasable_holds" | "protected_holds"; blockers: Blocker[] };

const ERRORS: Record<string, string> = {
  invalid_dates: "Ngày nhận phòng phải từ hôm nay trở đi, và ngày trả phòng sau ngày nhận.",
  invalid_guest: "Cần tên và số điện thoại hợp lệ của khách.",
  invalid_occupancy: "Số phòng hoặc số khách không hợp lệ.",
  guest_capacity_exceeded: "Số khách vượt sức chứa của số phòng đã chọn.",
  hold_protected: "Khách đang thanh toán cho phòng này nên không thể giải phóng.",
  not_held: "Booking này không còn ở trạng thái giữ chỗ.",
  room_available: "Phòng đang trống, hãy đặt trực tiếp.",
  sold_out: "Phòng đã bán hết cho các đêm này.",
  waitlist_not_offered: "Phòng chưa được giữ cho khách này.",
  waitlist_mismatch: "Thông tin đặt phòng không khớp với danh sách chờ.",
  hold_store_unavailable: "Hệ thống giữ phòng tạm thời không sẵn sàng.",
};

const today = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

async function send(url: string, method: string, body?: Record<string, unknown>) {
  const response = await fetch(url, {
    method, headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  return { ok: response.ok, data };
}

/** UC-06: availability, walk-in booking, hold release and the waitlist for one property. */
export function FrontDesk({ overview }: { overview: FrontDeskOverview }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [block, setBlock] = useState<Block | null>(null);
  const [form, setForm] = useState(() => ({
    roomTypeId: overview.rooms[0]?.roomTypeId ?? "", quantity: "1", guests: "1", checkIn: today(), checkOut: "",
    name: "", phone: "", email: "", channel: "WALK_IN",
  }));
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  async function run(work: () => Promise<{ ok: boolean; data: Record<string, unknown> & { error?: string } }>, done?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await work();
      if (!result.ok) {
        const code = result.data.error ?? "";
        if (code === "not_available" && result.data.reason) {
          setBlock({ reason: result.data.reason as Block["reason"], blockers: (result.data.blockers as Blocker[]) ?? [] });
        } else {
          setBlock(null);
          setError(ERRORS[code] ?? "Không thực hiện được. Vui lòng thử lại.");
        }
        return false;
      }
      setBlock(null);
      if (done) setNotice(done);
      router.refresh();
      return true;
    } catch {
      setError("Không kết nối được máy chủ.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const bookingBody = (extra: Record<string, unknown> = {}) => ({
    roomTypeId: form.roomTypeId, quantity: Number(form.quantity), guests: Number(form.guests),
    checkIn: form.checkIn, checkOut: form.checkOut, channel: form.channel,
    guest: { name: form.name, phone: form.phone, email: form.email || null }, ...extra,
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    void run(() => send("/api/host/front-desk/bookings", "POST", bookingBody()), "Đã tạo booking cho khách tại quầy.");
  };
  const release = (bookingId: string) =>
    run(() => send(`/api/host/front-desk/holds/${bookingId}/release`, "POST", {}), "Đã giải phóng giữ chỗ.");

  if (!overview.hotelId) {
    return <p className="card p-6 text-center text-sm text-muted">Bạn chưa có chỗ nghỉ nào đang hoạt động.</p>;
  }

  return (
    <div className="space-y-8">
      <section className="card overflow-x-auto" aria-label="Phòng trống">
        <table className="w-full min-w-[640px] text-left text-sm" data-testid="desk-availability">
          <thead className="bg-sand text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="px-4 py-3">Loại phòng</th>
              {overview.rooms[0]?.nights.map((night) => <th key={night.date} className="px-2 py-3 text-center">{formatDateShort(night.date)}</th>)}
            </tr>
          </thead>
          <tbody>
            {overview.rooms.map((room) => (
              <tr key={room.roomTypeId} className="border-t border-line" data-testid="desk-room">
                <td className="px-4 py-2 font-semibold">{room.name}</td>
                {room.nights.map((night) => (
                  <td key={night.date} className="px-2 py-2 text-center text-xs" data-testid="desk-night">
                    <span className="font-bold">{Math.max(0, night.free - night.held)}</span>
                    {night.held ? <span className="text-muted"> ({night.held} giữ)</span> : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card p-5" aria-label="Đặt phòng tại quầy">
        <h2 className="font-display text-lg font-extrabold">Khách đến quầy / đặt qua điện thoại</h2>
        <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-3" data-testid="walkin-form">
          <select className="input" value={form.roomTypeId} onChange={(e) => set("roomTypeId", e.target.value)} aria-label="Loại phòng" data-testid="walkin-room">
            {overview.rooms.map((room) => <option key={room.roomTypeId} value={room.roomTypeId}>{room.name}</option>)}
          </select>
          <DateInput label="Nhận phòng" value={form.checkIn} min={today()} onChange={(iso) => set("checkIn", iso)} testId="walkin-checkin" required icon="calendar" />
          <DateInput label="Trả phòng" value={form.checkOut} min={form.checkIn || today()} onChange={(iso) => set("checkOut", iso)} testId="walkin-checkout" required icon="calendarCheck" />
          <input className="input" type="number" min={1} max={5} value={form.quantity} onChange={(e) => set("quantity", e.target.value)} aria-label="Số phòng" data-testid="walkin-quantity" />
          <input className="input" type="number" min={1} value={form.guests} onChange={(e) => set("guests", e.target.value)} aria-label="Số khách" data-testid="walkin-guests" />
          <select className="input" value={form.channel} onChange={(e) => set("channel", e.target.value)} aria-label="Kênh" data-testid="walkin-channel">
            <option value="WALK_IN">Khách đến quầy</option>
            <option value="PHONE">Điện thoại</option>
          </select>
          <input className="input" placeholder="Tên khách" value={form.name} onChange={(e) => set("name", e.target.value)} required data-testid="walkin-name" />
          <input className="input" placeholder="Số điện thoại" value={form.phone} onChange={(e) => set("phone", e.target.value)} required data-testid="walkin-phone" />
          <input className="input" type="email" placeholder="Email (không bắt buộc)" value={form.email} onChange={(e) => set("email", e.target.value)} data-testid="walkin-email" />
          <div className="sm:col-span-3">
            <button type="submit" disabled={busy || !form.roomTypeId} className="btn btn-primary" data-testid="walkin-submit">Tạo booking tại quầy</button>
          </div>
        </form>

        {block?.reason === "sold_out" ? (
          <p role="alert" className="mt-3 rounded-lg bg-coral/10 px-3 py-2 text-sm font-semibold text-coral-dark" data-testid="walkin-sold-out">
            Phòng đã bán hết cho các đêm này. Hãy gợi ý ngày hoặc loại phòng khác.
          </p>
        ) : null}
        {block?.reason === "releasable_holds" ? (
          <div role="alert" className="mt-3 rounded-lg bg-gold/10 px-3 py-2 text-sm" data-testid="walkin-releasable">
            <p className="font-semibold">Phòng đang được giữ nhưng chưa ai thanh toán. Bạn có thể giải phóng giữ chỗ:</p>
            <ul className="mt-2 space-y-1">
              {block.blockers.filter((item) => item.releasable).map((item) => (
                <li key={item.bookingId} className="flex items-center justify-between gap-2 text-xs">
                  <span>{item.code} · {item.guestName} · hết hạn {formatDateTime(item.expiresAt)}</span>
                  <button type="button" disabled={busy} className="btn btn-outline btn-sm" onClick={() => release(item.bookingId)} data-testid="walkin-release">Giải phóng</button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {block?.reason === "protected_holds" ? (
          <div role="alert" className="mt-3 rounded-lg bg-gold/10 px-3 py-2 text-sm" data-testid="walkin-protected">
            <p className="font-semibold">Có khách đang thanh toán giữ phòng này nên chưa thể giải phóng. Thêm khách vào danh sách chờ, họ sẽ được giữ phòng nếu giữ chỗ hết hạn.</p>
            <button type="button" disabled={busy} className="btn btn-primary btn-sm mt-2" data-testid="walkin-waitlist"
              onClick={() => run(() => send("/api/host/front-desk/waitlist", "POST", {
                roomTypeId: form.roomTypeId, checkIn: form.checkIn, checkOut: form.checkOut, quantity: Number(form.quantity),
                guestName: form.name, guestPhone: form.phone,
              }), "Đã thêm khách vào danh sách chờ.")}>Thêm vào danh sách chờ</button>
          </div>
        ) : null}
        {error ? <p role="alert" className="mt-3 text-sm font-semibold text-coral-dark" data-testid="desk-error">{error}</p> : null}
        {notice ? <p className="mt-3 text-sm font-semibold text-teal-dark" data-testid="desk-notice">{notice}</p> : null}
      </section>

      <section className="space-y-2" aria-label="Giữ chỗ đang hoạt động">
        <h2 className="font-display text-lg font-extrabold">Giữ chỗ đang hoạt động ({overview.holds.length})</h2>
        {overview.holds.length === 0 ? <p className="text-sm text-muted">Không có phòng nào đang được giữ.</p> : (
          <ul className="space-y-2" data-testid="desk-holds">
            {overview.holds.map((hold) => (
              <li key={`${hold.bookingId}-${hold.roomTypeId}`} className="card flex flex-wrap items-center justify-between gap-3 p-3 text-sm" data-testid="desk-hold">
                <span>
                  <strong className="font-mono text-xs">{hold.code}</strong> · {hold.guestName} · {hold.quantity} × {hold.roomName} · {formatDate(hold.checkIn)} → {formatDate(hold.checkOut)}
                  <span className="block text-xs text-muted">Hết hạn {formatDateTime(hold.expiresAt)}</span>
                </span>
                {hold.releasable ? (
                  <button type="button" disabled={busy} className="btn btn-outline btn-sm" onClick={() => release(hold.bookingId)} data-testid="hold-release">Giải phóng</button>
                ) : <span className="chip chip-gold" data-testid="hold-protected">Đang thanh toán</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-label="Danh sách chờ">
        <h2 className="font-display text-lg font-extrabold">Danh sách chờ ({overview.waitlist.length})</h2>
        {overview.waitlist.length === 0 ? <p className="text-sm text-muted">Không có khách nào đang chờ.</p> : (
          <ul className="space-y-2" data-testid="desk-waitlist">
            {overview.waitlist.map((entry) => (
              <li key={entry.id} className="card flex flex-wrap items-center justify-between gap-3 p-3 text-sm" data-testid="desk-waiting" data-status={entry.status}>
                <span>
                  #{entry.position} · <strong>{entry.guestName}</strong> · {entry.guestPhone} · {entry.quantity} × {entry.roomName} · {formatDate(entry.checkIn)} → {formatDate(entry.checkOut)}
                  {entry.status === "OFFERED" && entry.holdExpiresAt ? (
                    <span className="block text-xs font-semibold text-teal-dark">Phòng đang được giữ cho khách đến {formatDateTime(entry.holdExpiresAt)}</span>
                  ) : <span className="block text-xs text-muted">Đang chờ phòng trống</span>}
                </span>
                <span className="flex gap-2">
                  {entry.status === "OFFERED" ? (
                    <button type="button" disabled={busy} className="btn btn-primary btn-sm" data-testid="waitlist-book"
                      onClick={() => run(() => send("/api/host/front-desk/bookings", "POST", {
                        roomTypeId: entry.roomTypeId, quantity: entry.quantity, guests: entry.quantity, checkIn: entry.checkIn, checkOut: entry.checkOut,
                        channel: "WALK_IN", waitlistId: entry.id, guest: { name: entry.guestName, phone: entry.guestPhone, email: null },
                      }), "Đã tạo booking từ danh sách chờ.")}>Đặt phòng</button>
                  ) : null}
                  <button type="button" disabled={busy} className="btn btn-outline btn-sm" data-testid="waitlist-remove"
                    onClick={() => run(() => send(`/api/host/front-desk/waitlist/${entry.id}`, "DELETE", {}), "Đã xóa khỏi danh sách chờ.")}>Xóa</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2" aria-label="Khách nhận phòng">
        <h2 className="font-display text-lg font-extrabold">Khách nhận phòng hôm nay và ngày mai ({overview.arrivals.length})</h2>
        {overview.arrivals.length === 0 ? <p className="text-sm text-muted">Chưa có khách nhận phòng.</p> : (
          <ul className="space-y-2" data-testid="desk-arrivals">
            {overview.arrivals.map((arrival) => (
              <li key={arrival.id} className="card p-3 text-sm" data-testid="desk-arrival">
                <strong className="font-mono text-xs">{arrival.code}</strong> · {arrival.guestName} · {arrival.guestPhone ?? "—"} · {arrival.rooms} phòng · {formatDate(arrival.checkIn)} → {formatDate(arrival.checkOut)}
                <span className="chip chip-gold ml-2">{arrival.channel === "ONLINE" ? "Online" : arrival.channel === "PHONE" ? "Điện thoại" : "Tại quầy"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
