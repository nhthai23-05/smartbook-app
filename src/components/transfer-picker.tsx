"use client";

import { useEffect, useMemo, useState } from "react";
import { vnd } from "@/lib/format";
import { DateInput } from "./date-input";
import { placeName } from "@/lib/ride-place";

// UC-05: the guest enters route, pickup time, passengers and luggage, sees the vehicle
// types that fit with their fixed price, and picks one.

export type RideDraft = {
  routeFareId: string;
  pickupTime: string;
  passengers: number;
  luggage: number;
  landingTime: string | null;
  /** Address typed by the guest instead of the airport/station of the fare; null for the fare's own point. */
  pickupAddress: string | null;
  price: number;
  vehicleType: string;
  /** Names for display: the property's name replaces "Khu vực …", the guest's address replaces the hub. */
  origin: string;
  destination: string;
};

type Option = {
  routeFareId: string;
  direction: "to_property" | "from_property";
  origin: string;
  destination: string;
  vehicleType: string;
  capacity: number;
  luggageLimit: number;
  price: number;
};

type Quote = { options: Option[]; hotelName?: string; noVehicleFits: boolean; noService: boolean };

type Direction = "to_property" | "from_property";

// Same limits as /api/transfers/options (MAX_RIDE_PASSENGERS, MAX_RIDE_LUGGAGE).
const MAX_PASSENGERS = 16;
const MAX_LUGGAGE = 30;
const SLOT_MINUTES = 30;
const SLOTS = Array.from({ length: (24 * 60) / SLOT_MINUTES }, (_, index) => {
  const minutes = index * SLOT_MINUTES;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});

/** Message for a count field that is empty, too low or too high; null when it is acceptable. */
function countError(text: string, min: number, max: number, noun: string) {
  if (text.trim() === "") {
    return min === 0
      ? `Vui lòng nhập số ${noun} (nhập 0 nếu không có).`
      : `Vui lòng nhập số ${noun}.`;
  }
  const value = Number(text);
  if (!Number.isInteger(value) || value < min) {
    return min === 0 ? `Số ${noun} không hợp lệ.` : `Cần ít nhất ${min} ${noun}.`;
  }
  if (value > max) return `Tối đa ${max} ${noun} mỗi chuyến. Với đoàn đông hơn, vui lòng đặt thêm chuyến.`;
  return null;
}

function toMinutes(clock: string) {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours * 60 + (minutes || 0);
}

/** The first 30-minute slot at or after a clock time such as "14:00". */
function roundUpToSlot(clock: string | undefined, fallback: string) {
  if (!clock || !/^\d{1,2}:\d{2}$/.test(clock)) return fallback;
  const minutes = Math.min(24 * 60 - SLOT_MINUTES, Math.ceil(toMinutes(clock) / SLOT_MINUTES) * SLOT_MINUTES);
  return SLOTS[minutes / SLOT_MINUTES];
}

/** "2027-01-16" -> "16/01/2027". */
function shortDate(iso: string) {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

/** Earliest allowed pickup as "YYYY-MM-DDTHH:MM" in local time (3 hours from now). */
function minimumPickup() {
  const soon = new Date(Date.now() + 3 * 3_600_000 + 60_000);
  soon.setSeconds(0, 0);
  const offset = soon.getTimezoneOffset() * 60_000;
  return new Date(soon.getTime() - offset).toISOString().slice(0, 16);
}

export function TransferPicker({
  hotelId,
  defaultPassengers,
  suggestedArrival,
  stayEnd,
  checkInTime,
  checkOutTime,
  arrivalWindow,
  onChange,
}: {
  hotelId: string;
  defaultPassengers: number;
  /** Check-in date (YYYY-MM-DD), when the guest also books a room; arrival rides are dated from it. */
  suggestedArrival?: string;
  /** Check-out date (YYYY-MM-DD); departure rides are dated from it. */
  stayEnd?: string;
  /** Hotel check-in and check-out times such as "14:00" and "12:00", used for warnings. */
  checkInTime?: string;
  checkOutTime?: string;
  /** The "expected arrival" window picked for the room, such as "14:00 - 15:00". */
  arrivalWindow?: string;
  onChange: (ride: RideDraft | null) => void;
}) {
  // Without a room booking next to it the ride is paid for on its own.
  const standalone = !suggestedArrival;
  const hasStay = Boolean(suggestedArrival && stayEnd);
  // The fields keep what the guest typed, so they can be emptied and retyped; the numbers below are
  // only used once the text is a valid count.
  const [passengersText, setPassengersText] = useState(String(Math.min(MAX_PASSENGERS, Math.max(1, defaultPassengers))));
  const [luggageText, setLuggageText] = useState(String(Math.min(Math.max(1, defaultPassengers), 10)));
  const passengersError = countError(passengersText, 1, MAX_PASSENGERS, "hành khách");
  const luggageError = countError(luggageText, 0, MAX_LUGGAGE, "hành lý");
  const passengers = passengersError ? 0 : Number(passengersText);
  const luggage = luggageError ? 0 : Number(luggageText);
  const occupancyValid = !passengersError && !luggageError;

  const arrivalClock = roundUpToSlot(checkInTime, "14:00");
  const departureClock = "09:00";
  const [direction, setDirection] = useState<Direction>("to_property");
  const [pickupDate, setPickupDate] = useState(suggestedArrival ?? "");
  const [pickupClock, setPickupClock] = useState(hasStay ? arrivalClock : "");
  const pickup = pickupDate && pickupClock ? `${pickupDate}T${pickupClock}` : "";
  const [landingDate, setLandingDate] = useState("");
  const [landingClock, setLandingClock] = useState("");
  const landing = landingDate && landingClock ? `${landingDate}T${landingClock}` : "";
  const [fareId, setFareId] = useState("");
  const [useOtherPlace, setUseOtherPlace] = useState(false);
  const [address, setAddress] = useState("");
  // The quote that was fetched for one passengers/luggage pair; a newer pair means loading.
  const [result, setResult] = useState<{ key: string; quote: Quote | null } | null>(null);
  const min = useMemo(() => minimumPickup(), []);
  const minDate = min.slice(0, 10);
  const minClock = min.slice(11, 16);
  const key = `${hotelId}|${passengers}|${luggage}`;

  useEffect(() => {
    if (!occupancyValid) return;
    const controller = new AbortController();
    // Wait for the guest to stop typing so each keystroke does not become a request.
    const timer = window.setTimeout(() => {
      fetch(`/api/transfers/options?hotelId=${hotelId}&passengers=${passengers}&luggage=${luggage}`, {
        signal: controller.signal,
      })
        .then((response) => (response.ok ? (response.json() as Promise<Quote>) : Promise.reject(new Error("bad"))))
        .then((data) => setResult({ key, quote: data }))
        .catch((error) => {
          if ((error as Error).name !== "AbortError") setResult({ key, quote: null });
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [hotelId, passengers, luggage, key, occupancyValid]);

  const current = result?.key === key ? result : null;
  const quote = current?.quote ?? (result?.quote ?? null);
  const loading = occupancyValid && !current;
  const failed = Boolean(occupancyValid && current && !current.quote);
  const hotelName = quote?.hotelName ?? "";

  const directions = useMemo(() => {
    const found = new Map<string, Option>();
    for (const option of quote?.options ?? []) if (!found.has(option.direction)) found.set(option.direction, option);
    return [...found.values()];
  }, [quote]);
  const activeDirection: Direction = directions.some((option) => option.direction === direction)
    ? direction
    : (directions[0]?.direction ?? direction);
  const shown = (quote?.options ?? []).filter((option) => option.direction === activeDirection);
  const selected = shown.find((option) => option.routeFareId === fareId) ?? null;
  // The airport, station or bus terminal of the fare: the origin when arriving, the destination when leaving.
  const hub = shown[0] ? (activeDirection === "to_property" ? shown[0].origin : shown[0].destination) : "";
  const hubName = placeName(hub, hotelName);
  const cleanAddress = address.replace(/\s+/g, " ").trim();
  const addressError = !useOtherPlace
    ? null
    : cleanAddress.length < 3
      ? "Vui lòng nhập địa chỉ (ít nhất 3 ký tự)."
      : cleanAddress.length > 200
        ? "Địa chỉ tối đa 200 ký tự."
        : null;
  const airport = !useOtherPlace && activeDirection === "to_property" && /sân bay/i.test(selected?.origin ?? "");

  // --- pickup date and time
  const dateMin = hasStay && suggestedArrival! > minDate ? suggestedArrival! : minDate;
  const dateMax = hasStay ? stayEnd : undefined;
  let pickupError: string | null = null;
  if (pickup) {
    if (hasStay && (pickupDate < suggestedArrival! || pickupDate > stayEnd!)) {
      pickupError = `Ngày đón phải nằm trong thời gian lưu trú (${shortDate(suggestedArrival!)} – ${shortDate(stayEnd!)}).`;
    } else if (pickup < min) {
      pickupError = "Giờ đón phải cách hiện tại ít nhất 3 giờ.";
    }
  }
  // Warnings do not block the booking; they point out times that clash with the room.
  const warnings: string[] = [];
  if (pickup && !pickupError && hasStay) {
    if (activeDirection === "to_property" && pickupDate === suggestedArrival && checkInTime && toMinutes(pickupClock) < toMinutes(checkInTime)) {
      warnings.push(
        `Xe đón lúc ${pickupClock}, sớm hơn giờ nhận phòng của khách sạn (${checkInTime}). Phòng có thể chưa sẵn sàng; bạn có thể gửi hành lý tại quầy lễ tân.`,
      );
    }
    if (activeDirection === "from_property" && pickupDate === stayEnd && checkOutTime && toMinutes(pickupClock) > toMinutes(checkOutTime)) {
      warnings.push(
        `Xe đón lúc ${pickupClock}, muộn hơn giờ trả phòng (${checkOutTime}). Vui lòng trả phòng đúng giờ và gửi hành lý tại quầy nếu cần.`,
      );
    }
    const windowEnd = /(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/.exec(arrivalWindow ?? "");
    if (activeDirection === "to_property" && pickupDate === suggestedArrival && windowEnd && toMinutes(pickupClock) > toMinutes(windowEnd[2])) {
      warnings.push(
        `Giờ đón ${pickupClock} muộn hơn "Giờ đến dự kiến" bạn đã chọn cho phòng (${arrivalWindow}). Hãy chỉnh một trong hai cho khớp để khách sạn chuẩn bị đúng giờ.`,
      );
    }
  }

  useEffect(() => {
    const time = pickup ? new Date(pickup) : null;
    if (
      !occupancyValid || !selected || !time || Number.isNaN(time.getTime()) || pickupError || addressError
    ) {
      onChange(null);
      return;
    }
    const landingTime = airport && landing ? new Date(landing) : null;
    const property = hotelName || undefined;
    const fromHub = placeName(selected.origin, property ?? "");
    const toHub = placeName(selected.destination, property ?? "");
    onChange({
      routeFareId: selected.routeFareId,
      pickupTime: time.toISOString(),
      passengers,
      luggage,
      landingTime: landingTime && !Number.isNaN(landingTime.getTime()) ? landingTime.toISOString() : null,
      pickupAddress: useOtherPlace ? cleanAddress : null,
      price: selected.price,
      vehicleType: selected.vehicleType,
      origin: useOtherPlace && selected.direction === "to_property" ? cleanAddress : fromHub,
      destination: useOtherPlace && selected.direction === "from_property" ? cleanAddress : toHub,
    });
    // onChange is stable enough for the parent; re-run only when the choice changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.routeFareId, pickup, landing, passengers, luggage, airport, occupancyValid, pickupError, addressError, useOtherPlace, cleanAddress, hotelName]);

  function chooseDirection(next: Direction) {
    setDirection(next);
    if (!hasStay) return;
    // Arrivals are dated from check-in, departures from check-out, each at a sensible hour.
    setPickupDate(next === "to_property" ? suggestedArrival! : stayEnd!);
    setPickupClock(next === "to_property" ? arrivalClock : departureClock);
  }

  if (loading && !quote) return <p className="text-sm text-muted">Đang tìm xe đưa đón…</p>;
  if (failed) return <p className="text-sm font-semibold text-coral-dark">Không tải được bảng giá xe. Vui lòng thử lại.</p>;
  if (quote?.noService) {
    return <p className="text-sm text-muted" data-testid="transfer-none">Khu vực này chưa có dịch vụ đưa đón.</p>;
  }

  const pickLabel = activeDirection === "to_property" ? "Điểm đón" : "Điểm trả";

  return (
    <div className="space-y-4" data-testid="transfer-picker">
      {directions.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Chiều đi">
          {directions.map((option) => (
            <button
              key={option.direction}
              type="button"
              role="radio"
              aria-checked={activeDirection === option.direction}
              data-testid={`ride-direction-${option.direction}`}
              onClick={() => chooseDirection(option.direction)}
              className={`rounded-full border px-3 py-1.5 text-xs font-bold ${
                activeDirection === option.direction ? "border-teal bg-teal/10 text-teal-dark" : "border-line bg-white text-muted"
              }`}
            >
              {placeName(option.origin, hotelName)} → {placeName(option.destination, hotelName)}
            </button>
          ))}
        </div>
      ) : null}

      {hub ? (
        <fieldset>
          <legend className="label">{pickLabel}</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={pickLabel}>
            <button
              type="button" role="radio" aria-checked={!useOtherPlace} data-testid="ride-place-hub"
              onClick={() => setUseOtherPlace(false)}
              className={`rounded-lg border px-3 py-2 text-left text-sm font-semibold ${
                !useOtherPlace ? "border-teal bg-teal/10 text-teal-dark" : "border-line bg-white text-muted"
              }`}
            >
              {hubName}
            </button>
            <button
              type="button" role="radio" aria-checked={useOtherPlace} data-testid="ride-place-other"
              onClick={() => setUseOtherPlace(true)}
              className={`rounded-lg border px-3 py-2 text-left text-sm font-semibold ${
                useOtherPlace ? "border-teal bg-teal/10 text-teal-dark" : "border-line bg-white text-muted"
              }`}
            >
              Địa điểm khác
            </button>
          </div>
          {useOtherPlace ? (
            <div className="mt-2">
              <input
                type="text" className="input" maxLength={200} autoComplete="off" data-testid="ride-address"
                placeholder="Số nhà, đường, phường/xã, thành phố"
                aria-label={`Địa chỉ ${activeDirection === "to_property" ? "đón" : "trả"}`}
                aria-invalid={Boolean(addressError)}
                aria-describedby={addressError ? "ride-address-error" : "ride-address-help"}
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
              {addressError ? (
                <span id="ride-address-error" role="alert" className="mt-1 block text-xs font-semibold text-coral-dark" data-testid="ride-address-error">
                  {addressError}
                </span>
              ) : (
                <span id="ride-address-help" className="mt-1 block text-[11px] text-muted">
                  Giá giữ nguyên theo tuyến. Nếu địa chỉ nằm ngoài khu vực phục vụ, đối tác có thể liên hệ hoặc từ chối chuyến.
                </span>
              )}
            </div>
          ) : null}
        </fieldset>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-4">
        <label>
          <span className="label">Số hành khách</span>
          <input
            type="text" inputMode="numeric" autoComplete="off" className="input" data-testid="ride-passengers"
            value={passengersText}
            aria-invalid={Boolean(passengersError)}
            aria-describedby={passengersError ? "ride-passengers-error" : undefined}
            onChange={(event) => setPassengersText(event.target.value.replace(/\D/g, "").slice(0, 3))}
          />
          {passengersError ? (
            <span id="ride-passengers-error" role="alert" className="mt-1 block text-xs font-semibold text-coral-dark" data-testid="ride-passengers-error">
              {passengersError}
            </span>
          ) : null}
        </label>
        <label>
          <span className="label">Số hành lý</span>
          <input
            type="text" inputMode="numeric" autoComplete="off" className="input" data-testid="ride-luggage"
            value={luggageText}
            aria-invalid={Boolean(luggageError)}
            aria-describedby={luggageError ? "ride-luggage-error" : undefined}
            onChange={(event) => setLuggageText(event.target.value.replace(/\D/g, "").slice(0, 3))}
          />
          {luggageError ? (
            <span id="ride-luggage-error" role="alert" className="mt-1 block text-xs font-semibold text-coral-dark" data-testid="ride-luggage-error">
              {luggageError}
            </span>
          ) : null}
        </label>
        <DateInput
          label="Ngày đón *" value={pickupDate} onChange={setPickupDate}
          min={dateMin} max={dateMax} hideRangeError testId="ride-pickup-date"
        />
        <label>
          <span className="label">Giờ đón *</span>
          <select
            className="input" data-testid="ride-pickup-time"
            value={pickupClock} onChange={(event) => setPickupClock(event.target.value)}
          >
            <option value="">Chọn giờ</option>
            {SLOTS.map((slot) => (
              <option key={slot} value={slot} disabled={pickupDate === minDate && slot < minClock}>
                {slot}
              </option>
            ))}
          </select>
        </label>
      </div>
      {pickupError ? (
        <p className="text-xs font-semibold text-coral-dark" role="alert" data-testid="ride-pickup-error">{pickupError}</p>
      ) : null}
      {warnings.map((warning) => (
        <p key={warning} className="rounded-lg bg-gold/10 px-3 py-2 text-xs font-semibold" role="status" data-testid="ride-pickup-warning">
          {warning}
        </p>
      ))}

      {!occupancyValid ? (
        <p className="rounded-lg bg-gold/10 px-3 py-2 text-sm font-semibold" role="status" data-testid="ride-fix-occupancy">
          Vui lòng nhập đúng số hành khách và số hành lý để xem các loại xe phù hợp.
        </p>
      ) : quote?.noVehicleFits ? (
        <p className="rounded-lg bg-gold/10 px-3 py-2 text-sm font-semibold" role="status" data-testid="ride-no-fit">
          Không có loại xe nào chở được {passengers} khách với {luggage} hành lý. Vui lòng giảm số khách/hành lý hoặc đặt nhiều chuyến.
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Loại xe">
          {shown.map((option) => (
            <label
              key={option.routeFareId}
              className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 text-sm ${
                fareId === option.routeFareId ? "border-teal bg-teal/5" : "border-line bg-white"
              }`}
            >
              <span>
                <input
                  type="radio" name="vehicle" className="mr-2 accent-teal" data-testid="ride-vehicle"
                  checked={fareId === option.routeFareId}
                  onChange={() => setFareId(option.routeFareId)}
                />
                <span className="font-bold">{option.vehicleType}</span>
                <span className="mt-0.5 block pl-6 text-xs text-muted">
                  Tối đa {option.capacity} khách · {option.luggageLimit} hành lý
                </span>
              </span>
              <span className="font-extrabold text-teal-dark">{vnd(option.price)}</span>
            </label>
          ))}
        </div>
      )}

      {airport ? (
        <div>
          <p className="label">Giờ máy bay hạ cánh (nếu có)</p>
          <div className="flex flex-wrap items-start gap-3">
            <DateInput label="Ngày hạ cánh" value={landingDate} onChange={setLandingDate} testId="ride-landing-date" className="w-56" />
            <label className="w-32">
              <span className="label">Giờ</span>
              <input
                type="time" className="input" value={landingClock} data-testid="ride-landing-time"
                onChange={(event) => setLandingClock(event.target.value)}
              />
            </label>
          </div>
          <span className="mt-1 block text-[11px] text-muted">
            Với đón sân bay, thời gian chờ miễn phí tính từ giờ hạ cánh.
          </span>
        </div>
      ) : null}
      <p className="text-[11px] text-muted">
        {standalone ? "Giá cố định theo tuyến, thanh toán trực tuyến ở bước tiếp theo." : "Giá cố định theo tuyến, thanh toán cùng đặt phòng."}{" "}
        Đặt xe trước giờ đón ít nhất 3 giờ. Giờ đón chia theo bước 30 phút để nhà xe sắp xếp xe và tài xế.
      </p>
    </div>
  );
}
