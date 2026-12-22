"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatDate } from "@/lib/format";
import { DateInput } from "./date-input";

type RoomOption = { roomTypeId: string; label: string; base: number };
type Allotment = { id: string; roomTypeId: string; roomName: string; startDate: string; endDate: string; rooms: number; note: string | null };

const ERRORS: Record<string, string> = {
  invalid_dates: "Khoảng ngày không hợp lệ (từ hôm nay, tối đa 365 ngày).",
  invalid_rooms: "Số phòng chưa hợp lệ.",
  allotment_exceeds_stock: "Số phòng vượt quá số phòng cơ bản của hạng phòng này.",
  allotment_overlap: "Đã có allotment trong khoảng ngày này. Hãy hủy allotment cũ trước.",
  allotment_below_booked: "Có đêm đã bán hoặc đang giữ nhiều phòng hơn số bạn nhập.",
  room_not_found: "Không tìm thấy hạng phòng.",
  rate_limited: "Bạn thao tác quá nhanh. Vui lòng thử lại sau.",
};

/** BR-08: rooms the property gives to SmartBook for a range of nights. */
export function HostAllotments({ rooms, allotments, today }: { rooms: RoomOption[]; allotments: Allotment[]; today: string }) {
  const router = useRouter();
  const [roomTypeId, setRoomTypeId] = useState(rooms[0]?.roomTypeId ?? "");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [count, setCount] = useState("1");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const room = rooms.find((item) => item.roomTypeId === roomTypeId);

  async function send(url: string, init: RequestInit, done: string) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(url, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...init });
      const data = (await response.json().catch(() => ({}))) as { error?: string; date?: string; booked?: number };
      if (!response.ok) {
        setFailed(true);
        setMessage(data.error === "allotment_below_booked" && data.date
          ? `Đêm ${formatDate(data.date)} đã có ${data.booked} phòng được bán hoặc giữ.`
          : (ERRORS[data.error ?? ""] ?? "Không thực hiện được. Vui lòng thử lại."));
        return;
      }
      setFailed(false);
      setMessage(done);
      router.refresh();
    } catch {
      setFailed(true);
      setMessage("Không kết nối được máy chủ.");
    } finally {
      setBusy(false);
    }
  }

  if (!rooms.length) return null;
  return (
    <section className="card p-5" aria-label="Allotment" data-testid="allotments">
      <h2 className="font-display text-lg font-extrabold">Allotment cho SmartBook</h2>
      <p className="mt-1 text-xs text-muted">
        Khai báo số phòng của mỗi hạng phòng mà SmartBook được bán trong một khoảng ngày; phần còn lại bạn giữ cho kênh khác hoặc hệ thống riêng.
        Khai báo không thể thấp hơn số phòng đã bán hoặc đang giữ.
      </p>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(event) => {
          event.preventDefault();
          void send("/api/host/allotments", { method: "POST", body: JSON.stringify({ roomTypeId, startDate, endDate, rooms: Number(count), note }) }, "Đã khai báo allotment.");
        }}
      >
        <label className="lg:col-span-2">
          <span className="label">Hạng phòng</span>
          <select className="input" value={roomTypeId} onChange={(event) => setRoomTypeId(event.target.value)} data-testid="allotment-room">
            {rooms.map((item) => <option key={item.roomTypeId} value={item.roomTypeId}>{item.label}</option>)}
          </select>
        </label>
        <DateInput label="Từ ngày" min={today} value={startDate} onChange={setStartDate} testId="allotment-start" required icon="calendar" />
        <DateInput label="Đến ngày" min={startDate || today} value={endDate} onChange={setEndDate} testId="allotment-end" required icon="calendarCheck" />
        <label>
          <span className="label">Số phòng{room ? ` (tối đa ${room.base})` : ""}</span>
          <input type="number" min={0} max={room?.base} className="input" value={count} onChange={(event) => setCount(event.target.value)} data-testid="allotment-rooms" />
        </label>
        <label className="sm:col-span-2 lg:col-span-4">
          <span className="label">Ghi chú</span>
          <input className="input" maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Ví dụ: còn lại bán qua kênh khác" />
        </label>
        <div className="flex items-end">
          <button type="submit" disabled={busy} className="btn btn-primary btn-sm" data-testid="allotment-save">Khai báo</button>
        </div>
      </form>
      {message ? (
        <p role={failed ? "alert" : "status"} className={`mt-3 text-xs font-semibold ${failed ? "text-coral-dark" : "text-teal-dark"}`} data-testid="allotment-message">{message}</p>
      ) : null}

      <ul className="mt-4 space-y-2 text-sm" data-testid="allotment-list">
        {allotments.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2" data-testid="allotment-row">
            <span>
              <strong>{item.roomName}</strong>: {item.rooms} phòng, {formatDate(item.startDate)} – {formatDate(item.endDate)}
              {item.note ? <span className="text-muted"> · {item.note}</span> : null}
            </span>
            <button type="button" disabled={busy} className="btn btn-outline btn-sm" data-testid="allotment-cancel"
              onClick={() => void send(`/api/host/allotments/${item.id}`, { method: "DELETE" }, "Đã hủy allotment; số phòng về mặc định.")}>
              Hủy
            </button>
          </li>
        ))}
        {allotments.length === 0 ? <li className="text-xs text-muted">Chưa có allotment nào đang áp dụng.</li> : null}
      </ul>
    </section>
  );
}
