import type { Metadata } from "next";
import { stayLimitError } from "@/lib/format";
import Link from "next/link";
import { SearchBar } from "@/components/search-bar";
import { HotelCard } from "@/components/hotel-card";
import { FacetSidebar } from "@/components/facet-sidebar";
import { SortSelect } from "@/components/sort-select";
import { OsmMap } from "@/components/osm-map";
import { Icon } from "@/components/icons";
import { destinations, loadHotels } from "@/lib/data";
import { getAvailableHotelPrices, hasDatabase } from "@/lib/db";
import {
  buildFacets,
  buildSearchHref,
  filterHotels,
  paginate,
  parseSearchQuery,
  sortHotels,
  toggleCsv,
} from "@/lib/search";
import { formatDate, hotelTypeLabels, vnd } from "@/lib/format";

export const dynamic = "force-dynamic";

/** Sorting and filtering re-render this page; reuse the catalog briefly instead of re-reading it. */
const CATALOG_CACHE_MS = 30_000;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: SearchParams;
}): Promise<Metadata> {
  const query = parseSearchQuery(await searchParams);
  const destination = destinations.find((item) => item.slug === query.destination);
  const title = destination ? `Chỗ nghỉ tại ${destination.name}` : "Tìm chỗ nghỉ";
  return {
    title,
    description: destination
      ? `So sánh chỗ nghỉ tại ${destination.name}, lọc theo giá, tiện nghi và tồn kho cho ngày bạn chọn.`
      : "Tìm và so sánh chỗ nghỉ trên khắp Việt Nam theo ngày, giá, tiện nghi và tồn kho thực tế.",
    alternates: { canonical: "/search" },
    robots: { index: false, follow: true },
  };
}

export default async function SearchPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const query = parseSearchQuery(params);
  const limit = stayLimitError(query.checkin, query.checkout);
  if (limit) {
    return (
      <div className="container-page py-8">
        <p role="alert" className="mb-4 font-semibold text-coral-dark">{limit.message}</p>
        <SearchBar key={JSON.stringify(query)} destinations={destinations} initial={query} variant="compact" />
      </div>
    );
  }
  // The catalog and the availability lookup do not depend on each other, so run them together:
  // each is a separate round trip to the database.
  const [hotels, availablePrices] = await Promise.all([
    loadHotels({ maxAgeMs: CATALOG_CACHE_MS }),
    hasDatabase()
      ? getAvailableHotelPrices(
          query.checkin,
          query.checkout,
          query.rooms,
          query.adults + query.children,
        ).catch((error: unknown) => {
          console.error("[search] availability lookup failed:", error);
          return null;
        })
      : Promise.resolve(null),
  ]);
  const pricedHotels =
    availablePrices === null
      ? hotels
      : hotels
          .filter((hotel) => availablePrices.has(hotel.id))
          .map((hotel) => ({ ...hotel, priceFrom: availablePrices.get(hotel.id) ?? hotel.priceFrom }));
  const base = query.destination
    ? pricedHotels.filter((hotel) => hotel.destination.slug === query.destination)
    : pricedHotels;
  const facets = buildFacets(base);
  const filtered = filterHotels(pricedHotels, query);
  const sorted = sortHotels(filtered, query.sort);
  const paged = paginate(sorted, query.page);
  const destinationName = destinations.find((item) => item.slug === query.destination)?.name;

  const pageNumbers = Array.from({ length: paged.totalPages }, (_, index) => index + 1).slice(
    Math.max(0, paged.page - 3),
    Math.max(6, paged.page + 2),
  );

  const activeChips: { label: string; href: string }[] = [];
  if (destinationName) {
    activeChips.push({
      label: destinationName,
      href: buildSearchHref(query, { destination: "", page: 1 }),
    });
  }
  if (query.stars) {
    for (const star of query.stars.split(",")) {
      activeChips.push({
        label: `${star} sao`,
        href: buildSearchHref(query, { stars: toggleCsv(query.stars, star), page: 1 }),
      });
    }
  }
  if (query.types) {
    for (const type of query.types.split(",")) {
      activeChips.push({
        label: hotelTypeLabels[type as keyof typeof hotelTypeLabels] ?? type,
        href: buildSearchHref(query, { types: toggleCsv(query.types, type), page: 1 }),
      });
    }
  }
  if (query.amenities) {
    for (const amenity of query.amenities.split(",")) {
      activeChips.push({
        label: amenity,
        href: buildSearchHref(query, { amenities: toggleCsv(query.amenities, amenity), page: 1 }),
      });
    }
  }
  if (query.rating > 0) {
    activeChips.push({
      label: `${query.rating}+ điểm`,
      href: buildSearchHref(query, { rating: 0, page: 1 }),
    });
  }
  if (query.minPrice > 0 || query.maxPrice > 0) {
    activeChips.push({
      label: `${query.minPrice ? vnd(query.minPrice) : "0"} – ${query.maxPrice ? vnd(query.maxPrice) : "không giới hạn"}`,
      href: buildSearchHref(query, { minPrice: 0, maxPrice: 0, page: 1 }),
    });
  }
  if (query.freeCancellation) {
    activeChips.push({
      label: "Hủy miễn phí",
      href: buildSearchHref(query, { freeCancellation: false, page: 1 }),
    });
  }
  if (query.breakfast) {
    activeChips.push({
      label: "Bữa sáng",
      href: buildSearchHref(query, { breakfast: false, page: 1 }),
    });
  }

  const mapHotel = paged.items[0] ?? hotels[0];
  const mapLat = mapHotel?.lat ?? 16.0471;
  const mapLng = mapHotel?.lng ?? 108.2062;

  return (
    <div className="bg-cream">
      <section className="border-b border-line bg-sand/80">
        <div className="container-page py-4">
          <SearchBar key={JSON.stringify(query)} destinations={destinations} initial={query} variant="compact" />
        </div>
      </section>

      <div className="container-page py-7">
        <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted" aria-label="Breadcrumb">
          <Link href="/" className="hover:text-teal">Trang chủ</Link>
          <span>/</span>
          <Link href="/search" className="hover:text-teal">Việt Nam</Link>
          {destinationName ? (
            <>
              <span>/</span>
              <span className="font-semibold text-ink">{destinationName}</span>
            </>
          ) : null}
          <span>/</span>
          <span className="font-semibold text-ink">Kết quả tìm kiếm</span>
        </nav>

        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="section-title">
              {destinationName ? `Chỗ nghỉ tại ${destinationName}` : "Chỗ nghỉ trên khắp Việt Nam"}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <span className="font-semibold text-ink">{paged.total} kết quả</span>
              <span>·</span>
              <span>{formatDate(query.checkin)} → {formatDate(query.checkout)}</span>
              <span>·</span>
              <span>{query.adults + query.children} khách · {query.rooms} phòng</span>
              {availablePrices && paged.total === 0 ? null : availablePrices ? (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-teal-dark">
                    <Icon name="check" size={13} />
                    còn phòng cho ngày đã chọn
                  </span>
                </>
              ) : (
                <>
                  <span>·</span>
                  <span className="text-gold-dark">chưa kiểm tra được tồn kho</span>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a href="#map" className="btn btn-outline btn-sm hidden items-center gap-1.5 md:inline-flex">
              <Icon name="mapPin" size={15} />
              Bản đồ
            </a>
            <SortSelect query={query} />
          </div>
        </div>

        {activeChips.length > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-muted">Đang lọc:</span>
            {activeChips.map((chip) => (
              <Link key={chip.label} href={chip.href} className="chip chip-teal gap-1 hover:bg-teal/20">
                {chip.label}
                <Icon name="close" size={12} />
              </Link>
            ))}
            <Link
              href={buildSearchHref(query, {
                destination: "",
                minPrice: 0,
                maxPrice: 0,
                stars: "",
                types: "",
                amenities: "",
                rating: 0,
                freeCancellation: false,
                breakfast: false,
                page: 1,
              })}
              className="text-xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline"
            >
              Xóa tất cả
            </Link>
          </div>
        ) : null}

        <div className="mt-5 grid gap-6 lg:grid-cols-[276px_1fr]">
          <FacetSidebar key={`${query.minPrice}:${query.maxPrice}`} facets={facets} query={query} />

          <div>
            {paged.items.length > 0 ? (
              <>
                <div id="map" className="mb-4 hidden md:block">
                  <OsmMap
                    lat={mapLat}
                    lng={mapLng}
                    zoom={12}
                    title={`Bản đồ khu vực ${destinationName ?? "Việt Nam"}`}
                    label={`${destinationName ?? "Toàn quốc"} · ${paged.total} chỗ nghỉ`}
                    subLabel="Bản đồ OpenStreetMap · chọn một chỗ nghỉ để xem vị trí chính xác"
                    className="h-52"
                    overlay={
                      <div className="rounded-xl bg-white/95 px-3 py-2 shadow-sm">
                        <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                          <Icon name="mapPin" size={14} className="text-teal-dark" />
                          {destinationName ?? "Toàn quốc"} · {paged.total} chỗ nghỉ
                        </p>
                        <p className="mt-0.5 text-[10px] text-muted">Khu vực đang tìm kiếm</p>
                      </div>
                    }
                  />
                </div>

                <div className="grid gap-4">
                  {paged.items.map((hotel, index) => (
                    <HotelCard
                      key={hotel.id}
                      hotel={hotel}
                      query={query}
                      priority={index < 3}
                      variant="row"
                    />
                  ))}
                </div>

                {paged.totalPages > 1 ? (
                  <div className="mt-8 flex flex-wrap items-center justify-center gap-1.5">
                    {paged.page > 1 ? (
                      <Link href={buildSearchHref(query, { page: paged.page - 1 })} className="btn btn-outline btn-sm">
                        <Icon name="chevronRight" size={15} className="rotate-180" />
                        Trước
                      </Link>
                    ) : null}
                    {pageNumbers.map((page) => (
                      <Link
                        key={page}
                        href={buildSearchHref(query, { page })}
                        className={`grid h-9 w-9 place-items-center rounded-full text-sm font-semibold ${
                          page === paged.page ? "bg-teal-dark text-white" : "bg-white text-ink ring-1 ring-line hover:bg-sand"
                        }`}
                      >
                        {page}
                      </Link>
                    ))}
                    {paged.page < paged.totalPages ? (
                      <Link href={buildSearchHref(query, { page: paged.page + 1 })} className="btn btn-outline btn-sm">
                        Sau
                        <Icon name="chevronRight" size={15} />
                      </Link>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : (
              <div className="card p-10 text-center">
                <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-sand text-teal-dark">
                  <Icon name="search" size={22} />
                </span>
                <h2 className="mt-3 font-display text-xl font-extrabold">
                  {availablePrices ? "Không còn chỗ trống phù hợp" : "Không tìm thấy chỗ nghỉ phù hợp"}
                </h2>
                <p className="mt-2 text-sm text-muted">
                  {availablePrices
                    ? "Thử đổi ngày, giảm số phòng hoặc bỏ bớt bộ lọc."
                    : "Thử bỏ bớt bộ lọc hoặc chọn điểm đến khác."}
                </p>
                <Link
                  href={buildSearchHref(query, {
                    destination: "",
                    minPrice: 0,
                    maxPrice: 0,
                    stars: "",
                    types: "",
                    amenities: "",
                    rating: 0,
                    freeCancellation: false,
                    breakfast: false,
                    page: 1,
                  })}
                  className="btn btn-primary mt-5"
                >
                  Xóa bộ lọc
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
