"use client";

import Link from "next/link";
import { useState } from "react";
import type { Hotel, SearchQuery } from "@/lib/types";
import { formatDate, nightsBetween, shortVnd, vnd } from "@/lib/format";
import {
  type Availability,
  MAX_ROOMS,
  type Selection,
  availableFor,
  cheapestRoom,
  roomIssue,
  selectedCount,
  selectionHref,
  selectionIssue,
  stayParams,
} from "@/lib/room-selection";
import { Icon } from "./icons";

type Props = {
  hotel: Hotel;
  query: SearchQuery;
  availability?: Availability;
};

export function RoomTable({ hotel, query, availability = null }: Props) {
  // Start with the cheapest room that fits the search, as before. The guest can then
  // add other room types; every change is checked against the stock of each night.
  const [selection, setSelection] = useState<Selection>(() => {
    const first = cheapestRoom(hotel.rooms, query, availability);
    return first ? { [first.id]: query.rooms } : {};
  });
  const guests = query.adults + query.children;
  const nights = nightsBetween(query.checkin, query.checkout);
  const total = selectedCount(selection);
  const chosen = hotel.rooms.filter((room) => (selection[room.id] ?? 0) > 0);
  const selectionProblem = chosen.length ? selectionIssue(hotel.rooms, selection, query, availability) : null;
  const roomTotal = chosen.reduce((sum, room) => sum + room.price * nights * selection[room.id], 0);
  const taxTotal = chosen.reduce(
    (sum, room) => sum + Math.round(room.price * nights * selection[room.id] * room.taxRate),
    0,
  );
  const grandTotal = roomTotal + taxTotal;

  function setQuantity(roomId: string, quantity: number) {
    setSelection((current) => {
      const next = { ...current };
      if (quantity > 0) next[roomId] = quantity;
      else delete next[roomId];
      return next;
    });
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_330px]">
      <div>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="section-title text-2xl">Phòng trống</h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <Icon name="calendar" size={15} />
              {formatDate(query.checkin)} → {formatDate(query.checkout)}
              <span>·</span>
              {nights} đêm
              <span>·</span>
              {guests} khách
              {availability ? (
                <>
                  <span>·</span>
                  <span className="font-semibold text-teal-dark">tồn kho đã kiểm tra theo ngày</span>
                </>
              ) : (
                <>
                  <span>·</span>
                  <span className="text-gold-dark">chưa kiểm tra tồn kho</span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="mt-4 hidden grid-cols-[1.5fr_0.9fr_1.1fr_auto] gap-4 rounded-xl bg-sand px-4 py-2.5 text-[10px] font-extrabold uppercase tracking-wider text-muted md:grid">
          <span>Loại chỗ ở</span>
          <span>Giá mỗi đêm</span>
          <span>Các lựa chọn</span>
          <span className="text-right">Chọn</span>
        </div>

        <div className="mt-3 space-y-3">
          {hotel.rooms.map((room, index) => {
            const quantity = selection[room.id] ?? 0;
            const active = quantity > 0;
            const availableCount = availableFor(room, availability);
            // A room cannot be picked when it is sold out or too small even for one room.
            const issue = roomIssue(room, { ...query, rooms: 1 }, availability) && availableCount < 1
              ? roomIssue(room, { ...query, rooms: 1 }, availability)
              : null;
            const maxQuantity = Math.min(MAX_ROOMS, availableCount);
            return (
              <div
                key={room.id}
                data-testid={`room-card-${index}`}
                className={`card p-4 transition ${
                  issue
                    ? "opacity-70"
                    : active
                      ? "border-teal ring-2 ring-teal/20"
                      : "hover:border-teal/40"
                }`}
              >
                <div className="grid gap-4 md:grid-cols-[1.5fr_0.9fr_1.1fr_auto] md:items-center">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="font-display text-base font-extrabold">{room.name}</h3>
                      {room.refundable ? <span className="chip chip-teal">Hủy miễn phí</span> : null}
                      {room.breakfast ? <span className="chip chip-gold">Bữa sáng</span> : null}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {room.sizeM2} m² · {room.bed} · tối đa {room.maxGuests} khách · view {room.view}
                    </p>
                    <p
                      className={`mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold ${
                        issue ? "text-coral-dark" : "text-teal-dark"
                      }`}
                    >
                      <Icon name={issue ? "close" : "door"} size={13} />
                      {issue ??
                        (availableCount > MAX_ROOMS
                          ? `Còn ${availableCount} phòng với giá này · mỗi đơn đặt tối đa ${MAX_ROOMS} phòng`
                          : `Còn ${availableCount} phòng với giá này`)}
                    </p>
                  </div>

                  <div>
                    {room.originalPrice > room.price ? (
                      <p className="text-xs text-muted line-through">{shortVnd(room.originalPrice)}</p>
                    ) : null}
                    <p className="font-display text-xl font-extrabold text-ink">{vnd(room.price)}</p>
                    <p className="text-[10px] text-muted">chưa gồm thuế/phí</p>
                  </div>

                  <div className="space-y-1 text-[11px] text-muted">
                    <p className="flex items-center gap-1.5">
                      <Icon name={room.refundable ? "check" : "close"} size={13} className={room.refundable ? "text-teal-dark" : "text-coral-dark"} />
                      {room.refundable ? "Hủy miễn phí trước hạn" : "Không hoàn tiền"}
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Icon name={room.breakfast ? "coffee" : "utensilsCrossed"} size={13} className={room.breakfast ? "text-gold-dark" : "text-muted"} />
                      {room.breakfast ? "Bao gồm bữa sáng" : "Không gồm bữa sáng"}
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Icon name="creditCard" size={13} />
                      Thanh toán trực tuyến khi đặt
                    </p>
                  </div>

                  <div className="md:min-w-32 md:text-right">
                    <label className="block text-[11px] font-semibold text-muted">
                      Số phòng
                      <select
                        data-testid={`room-qty-${index}`}
                        aria-label={`Số phòng ${room.name}`}
                        value={quantity}
                        disabled={maxQuantity < 1}
                        onChange={(event) => setQuantity(room.id, Number(event.target.value))}
                        className="input mt-1 w-full py-1.5! md:w-28 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <option value={0}>{maxQuantity < 1 ? "Hết phòng" : "0"}</option>
                        {Array.from({ length: maxQuantity }, (_, i) => i + 1).map((value) => (
                          <option key={value} value={value}>{value}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div className="card p-4">
          <h3 className="font-display text-base font-extrabold">Tóm tắt lựa chọn</h3>
          {chosen.length ? (
            <>
              <div className="mt-3 space-y-2 rounded-xl bg-sand p-3">
                {chosen.map((room) => (
                  <div key={room.id} className="flex items-start justify-between gap-2 text-sm">
                    <p className="font-bold">{room.name}</p>
                    <p className="shrink-0 text-xs font-semibold text-muted">× {selection[room.id]}</p>
                  </div>
                ))}
                <p className="text-xs text-muted">
                  {nights} đêm · {total} phòng · {guests} khách
                </p>
                <p className="flex items-center gap-1 text-xs font-semibold text-teal-dark">
                  <Icon name="calendarCheck" size={14} />
                  {formatDate(query.checkin)} → {formatDate(query.checkout)}
                </p>
              </div>

              <dl className="mt-4 space-y-2 text-sm">
                {chosen.map((room) => (
                  <div key={room.id} className="flex justify-between gap-2">
                    <dt className="text-muted">{vnd(room.price)} × {nights} đêm × {selection[room.id]}</dt>
                    <dd className="font-semibold">{vnd(room.price * nights * selection[room.id])}</dd>
                  </div>
                ))}
                <div className="flex justify-between">
                  <dt className="text-muted">Thuế & phí</dt>
                  <dd className="font-semibold">{vnd(taxTotal)}</dd>
                </div>
                <div className="divider" />
                <div className="flex justify-between text-base">
                  <dt className="font-bold">Tổng cộng</dt>
                  <dd className="font-extrabold text-teal-dark">{vnd(grandTotal)}</dd>
                </div>
              </dl>

              {selectionProblem ? (
                <p role="status" className="mt-3 rounded-lg bg-coral/10 px-3 py-2 text-xs font-semibold text-coral-dark">
                  {selectionProblem}
                </p>
              ) : (
                <Link
                  href={selectionHref(hotel.slug, selection, query)}
                  data-testid="room-book"
                  className="btn btn-primary mt-4 w-full gap-2"
                >
                  Đặt ngay
                  <Icon name="arrowRight" size={16} />
                </Link>
              )}
              <div className="mt-3 space-y-1.5 text-[11px] text-muted">
                <p className="flex items-center gap-1.5">
                  <Icon name="check" size={13} className="text-teal-dark" />
                  Phòng được giữ 10 phút khi bạn bắt đầu đặt
                </p>
                <p className="flex items-center gap-1.5">
                  <Icon name="shield" size={13} className="text-teal-dark" />
                  Thanh toán trực tuyến · Hủy theo chính sách hạng phòng
                </p>
                <p className="flex items-center gap-1.5">
                  <Icon name="check" size={13} className="text-teal-dark" />
                  Tồn kho được kiểm tra lại khi xác nhận
                </p>
              </div>
            </>
          ) : (
            <div className="mt-3 text-sm text-muted" role="status">
              <p>
                {hotel.rooms.some((room) => availableFor(room, availability) > 0)
                  ? "Chọn số phòng ở từng hạng phòng để xem tóm tắt và giá."
                  : `Không có hạng phòng nào còn trống cho ${guests} khách. Hãy đổi ngày hoặc tìm lại.`}
              </p>
              <Link href={`/search?${stayParams(query)}`} className="mt-2 inline-block font-bold text-teal-dark">
                Đổi ngày hoặc số khách
              </Link>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
