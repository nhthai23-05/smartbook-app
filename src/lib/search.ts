import type { Facets, Hotel, SearchQuery, SortKey } from "./types";
import { addDaysISO, hotelTypeLabels, isValidISODate, todayISO, typeLabel } from "./format";

export const PAGE_SIZE = 12;

// Limits of the three counters in the guest picker.
export const LIMITS = {
  adults: { min: 1, max: 50, noun: "người lớn" },
  children: { min: 0, max: 20, noun: "trẻ em" },
  rooms: { min: 1, max: 50, noun: "phòng" },
} as const;

const SORT_KEYS: SortKey[] = ["recommended", "price_asc", "price_desc", "rating", "distance"];

export function defaultSearchQuery(): SearchQuery {
  const checkin = addDaysISO(todayISO(), 7);
  return {
    destination: "",
    checkin,
    checkout: addDaysISO(checkin, 2),
    adults: 2,
    children: 0,
    rooms: 1,
    minPrice: 0,
    maxPrice: 0,
    stars: "",
    types: "",
    amenities: "",
    rating: 0,
    freeCancellation: false,
    breakfast: false,
    sort: "recommended",
    page: 1,
  };
}

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function asNumber(value: string | string[] | undefined, fallback: number) {
  const raw = first(value);
  const parsed = raw ? Number(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asInteger(value: string | string[] | undefined, fallback: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Math.trunc(asNumber(value, fallback))));
}

function asDate(value: string | string[] | undefined, fallback: string) {
  const raw = first(value);
  return raw && isValidISODate(raw) ? raw : fallback;
}

function csv(value: string | string[] | undefined) {
  return (first(value) ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12)
    .join(",");
}

export function parseSearchQuery(params: Record<string, string | string[] | undefined>): SearchQuery {
  const defaults = defaultSearchQuery();
  const today = todayISO();
  let checkin = asDate(params.checkin, defaults.checkin);
  if (checkin < today) checkin = today;

  let checkout = asDate(params.checkout, defaults.checkout);
  if (checkout <= checkin) checkout = addDaysISO(checkin, 2);

  let minPrice = Math.max(0, Math.trunc(asNumber(params.minPrice, 0)));
  let maxPrice = Math.max(0, Math.trunc(asNumber(params.maxPrice, 0)));
  if (maxPrice > 0 && minPrice > maxPrice) {
    [minPrice, maxPrice] = [maxPrice, minPrice];
  }

  const sortRaw = first(params.sort) as SortKey | undefined;
  const sort = sortRaw && SORT_KEYS.includes(sortRaw) ? sortRaw : defaults.sort;

  return {
    destination: (first(params.destination) ?? defaults.destination).trim().slice(0, 100),
    checkin,
    checkout,
    adults: asInteger(params.adults, defaults.adults, LIMITS.adults.min, LIMITS.adults.max),
    children: asInteger(params.children, defaults.children, LIMITS.children.min, LIMITS.children.max),
    rooms: asInteger(params.rooms, defaults.rooms, LIMITS.rooms.min, LIMITS.rooms.max),
    minPrice,
    maxPrice,
    stars: csv(params.stars),
    types: csv(params.types),
    amenities: csv(params.amenities),
    rating: asInteger(params.rating, 0, 0, 10),
    freeCancellation: first(params.freeCancellation) === "1",
    breakfast: first(params.breakfast) === "1",
    sort,
    page: asInteger(params.page, 1, 1, 10_000),
  };
}

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[Đđ]/g, "d")
    .toLowerCase();
}

export function filterHotels(list: Hotel[], query: SearchQuery) {
  const stars = query.stars ? query.stars.split(",").map(Number) : [];
  const types = query.types ? query.types.split(",") : [];
  const amenities = query.amenities ? query.amenities.split(",") : [];
  const destination = query.destination ? normalize(query.destination) : "";

  return list.filter((hotel) => {
    if (destination) {
      const haystack = normalize(`${hotel.destination.slug} ${hotel.destination.name} ${hotel.name}`);
      if (!haystack.includes(destination)) return false;
    }
    if (query.minPrice > 0 && hotel.priceFrom < query.minPrice) return false;
    if (query.maxPrice > 0 && hotel.priceFrom > query.maxPrice) return false;
    if (stars.length > 0 && !stars.includes(hotel.stars)) return false;
    if (types.length > 0 && !types.includes(hotel.type)) return false;
    if (amenities.length > 0 && !amenities.every((amenity) => hotel.amenities.includes(amenity))) return false;
    if (query.rating > 0 && hotel.rating < query.rating) return false;
    if (query.freeCancellation && !hotel.freeCancellation) return false;
    if (query.breakfast && !hotel.breakfastIncluded) return false;
    return true;
  });
}

export function sortHotels(list: Hotel[], sort: SortKey) {
  const copy = [...list];
  switch (sort) {
    case "price_asc":
      return copy.sort((a, b) => a.priceFrom - b.priceFrom);
    case "price_desc":
      return copy.sort((a, b) => b.priceFrom - a.priceFrom);
    case "rating":
      return copy.sort((a, b) => b.rating - a.rating);
    case "distance":
      return copy.sort((a, b) => a.distanceToCenterKm - b.distanceToCenterKm);
    default:
      return copy.sort(
        (a, b) => b.rating * Math.log10(b.reviewCount + 10) - a.rating * Math.log10(a.reviewCount + 10),
      );
  }
}

export function paginate<T>(list: T[], page: number, size = PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil(list.length / size));
  const current = Math.min(Math.max(1, page), totalPages);
  const start = (current - 1) * size;
  return {
    items: list.slice(start, start + size),
    page: current,
    totalPages,
    total: list.length,
  };
}

export function buildFacets(list: Hotel[]): Facets {
  const typeCounts = new Map<string, number>();
  const starCounts = new Map<number, number>();
  const amenityCounts = new Map<string, number>();
  const destinationCounts = new Map<string, { label: string; count: number }>();
  let priceMin = Number.POSITIVE_INFINITY;
  let priceMax = 0;

  for (const hotel of list) {
    typeCounts.set(hotel.type, (typeCounts.get(hotel.type) ?? 0) + 1);
    starCounts.set(hotel.stars, (starCounts.get(hotel.stars) ?? 0) + 1);
    for (const amenity of hotel.amenities) {
      amenityCounts.set(amenity, (amenityCounts.get(amenity) ?? 0) + 1);
    }
    const destination = destinationCounts.get(hotel.destination.slug) ?? {
      label: hotel.destination.name,
      count: 0,
    };
    destination.count += 1;
    destinationCounts.set(hotel.destination.slug, destination);
    priceMin = Math.min(priceMin, hotel.priceFrom);
    priceMax = Math.max(priceMax, hotel.priceFrom);
  }

  return {
    destinations: [...destinationCounts.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .map(([value, meta]) => ({ value, label: meta.label, count: meta.count })),
    types: [...typeCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([value, count]) => ({
        value,
        label: hotelTypeLabels[value as keyof typeof hotelTypeLabels] ?? typeLabel(value as never),
        count,
      })),
    stars: [5, 4, 3, 2, 1]
      .filter((star) => (starCounts.get(star) ?? 0) > 0)
      .map((star) => ({ value: String(star), label: `${star} sao`, count: starCounts.get(star) ?? 0 })),
    amenities: [...amenityCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([value, count]) => ({ value, label: value, count })),
    priceMin: Number.isFinite(priceMin) ? priceMin : 0,
    priceMax,
    total: list.length,
  };
}

export function buildSearchParams(query: SearchQuery) {
  const params = new URLSearchParams();
  if (query.destination) params.set("destination", query.destination);
  params.set("checkin", query.checkin);
  params.set("checkout", query.checkout);
  params.set("adults", String(query.adults));
  params.set("children", String(query.children));
  params.set("rooms", String(query.rooms));
  if (query.minPrice > 0) params.set("minPrice", String(query.minPrice));
  if (query.maxPrice > 0) params.set("maxPrice", String(query.maxPrice));
  if (query.stars) params.set("stars", query.stars);
  if (query.types) params.set("types", query.types);
  if (query.amenities) params.set("amenities", query.amenities);
  if (query.rating > 0) params.set("rating", String(query.rating));
  if (query.freeCancellation) params.set("freeCancellation", "1");
  if (query.breakfast) params.set("breakfast", "1");
  params.set("sort", query.sort);
  params.set("page", String(query.page));
  return params.toString();
}

export function buildSearchHref(query: SearchQuery, overrides: Partial<SearchQuery> = {}) {
  return `/search?${buildSearchParams({ ...query, ...overrides })}`;
}

export function toggleCsv(current: string, value: string) {
  const values = current ? current.split(",") : [];
  return values.includes(value) ? values.filter((item) => item !== value).join(",") : [...values, value].join(",");
}
