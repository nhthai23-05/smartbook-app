import type { RoomType, SearchQuery } from "./types";

export type Availability = Record<string, number> | null;
export const MAX_ROOMS = 500;
export const MAX_GUESTS = 2000;

// A per-night inventory override can be higher OR lower than the default.
export function availableFor(room: RoomType, availability: Availability) {
  return availability === null ? room.roomsLeft : (availability[room.id] ?? 0);
}

export function roomIssue(room: RoomType, query: SearchQuery, availability: Availability) {
  const guests = query.adults + query.children;
  const available = availableFor(room, availability);
  if (!Number.isInteger(query.rooms) || query.rooms < 1 || query.rooms > MAX_ROOMS) {
    return `Vui lòng chọn từ 1 đến ${MAX_ROOMS} phòng`;
  }
  if (available < 1) return "Hết phòng cho khoảng ngày đã chọn";
  if (available < query.rooms) return `Chỉ còn ${available} phòng, không đủ ${query.rooms} phòng`;
  if (guests > MAX_GUESTS) return `Mỗi đơn tối đa ${MAX_GUESTS} khách`;
  if (guests > room.maxGuests * query.rooms) {
    return `${query.rooms} phòng không đủ chỗ cho ${guests} khách`;
  }
  return null;
}

export type RoomOffer = Pick<RoomType, "id" | "price" | "maxGuests" | "roomsLeft">;

// Keep a single rate when possible. Otherwise the largest capacities give a
// feasible mix whenever any combination of exactly this many rooms fits.
export function roomOffer(rooms: RoomOffer[], count: number, guests: number, availability: Availability = null) {
  if (count < 1 || count > MAX_ROOMS || guests > MAX_GUESTS) return null;
  const stock = (room: RoomOffer) => availability === null ? room.roomsLeft : (availability[room.id] ?? 0);
  const options = rooms.filter((room) => stock(room) > 0);
  const single = options
    .filter((room) => stock(room) >= count && room.maxGuests * count >= guests)
    .sort((a, b) => a.price - b.price || a.id.localeCompare(b.id))[0];
  if (single) return { price: single.price, selection: { [single.id]: count } };

  const selection: Selection = {};
  let remaining = count;
  let capacity = 0;
  let price = Infinity;
  options.sort((a, b) => b.maxGuests - a.maxGuests || a.price - b.price || a.id.localeCompare(b.id));
  for (const room of options) {
    const quantity = Math.min(remaining, stock(room));
    selection[room.id] = quantity;
    capacity += quantity * room.maxGuests;
    price = Math.min(price, room.price);
    remaining -= quantity;
    if (!remaining) return capacity >= guests ? { price, selection } : null;
  }
  return null;
}

export function stayParams(query: SearchQuery) {
  return new URLSearchParams({
    checkin: query.checkin,
    checkout: query.checkout,
    adults: String(query.adults),
    children: String(query.children),
    rooms: String(query.rooms),
  });
}

export function bookingHref(slug: string, roomId: string, query: SearchQuery) {
  const params = stayParams(query);
  params.set("room", roomId);
  params.set("qty", String(query.rooms));
  return `/booking/${slug}?${params}`;
}

// A booking may combine several room types of one property (BR-02). A selection maps
// room ids to the number of rooms wanted.
export type Selection = Record<string, number>;

export function selectedCount(selection: Selection) {
  return Object.values(selection).reduce((sum, quantity) => sum + quantity, 0);
}

/** First problem that stops this combination of rooms from being booked, if any. */
export function selectionIssue(
  rooms: RoomType[],
  selection: Selection,
  query: SearchQuery,
  availability: Availability,
) {
  const chosen = rooms.filter((room) => (selection[room.id] ?? 0) > 0);
  const total = selectedCount(selection);
  if (!chosen.length || total < 1) return "Vui lòng chọn ít nhất một phòng";
  if (total > MAX_ROOMS) return `Mỗi đơn tối đa ${MAX_ROOMS} phòng`;
  const guests = query.adults + query.children;
  if (guests > MAX_GUESTS) return `Mỗi đơn tối đa ${MAX_GUESTS} khách`;
  for (const room of chosen) {
    const wanted = selection[room.id];
    const available = availableFor(room, availability);
    if (available < 1) return `${room.name}: hết phòng cho khoảng ngày đã chọn`;
    if (available < wanted) return `${room.name}: chỉ còn ${available} phòng`;
  }
  const capacity = chosen.reduce((sum, room) => sum + room.maxGuests * selection[room.id], 0);
  if (guests > capacity) return `${total} phòng không đủ chỗ cho ${guests} khách`;
  return null;
}

export function encodeSelection(selection: Selection) {
  return Object.entries(selection)
    .filter(([, quantity]) => quantity > 0)
    .map(([roomId, quantity]) => `${roomId}:${quantity}`)
    .join(",");
}

export function decodeSelection(value: string | undefined): Selection {
  const selection: Selection = {};
  for (const part of (value ?? "").split(",")) {
    const [roomId, quantity] = part.split(":");
    const count = Number(quantity);
    if (roomId && Number.isInteger(count) && count > 0 && count <= MAX_ROOMS) {
      selection[roomId] = (selection[roomId] ?? 0) + count;
    }
  }
  return selection;
}

export function selectionHref(slug: string, selection: Selection, query: SearchQuery) {
  const params = stayParams({ ...query, rooms: selectedCount(selection) });
  params.set("sel", encodeSelection(selection));
  return `/booking/${slug}?${params}`;
}
