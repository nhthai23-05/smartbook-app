import Image from "next/image";
import Link from "next/link";
import type { Hotel, SearchQuery } from "@/lib/types";
import { distanceFromCenter, scoreLabel, shortVnd, typeLabel, vnd } from "@/lib/format";
import { FavoriteButton } from "./favorite-button";
import { Icon } from "./icons";

type Props = {
  hotel: Hotel;
  query?: SearchQuery;
  priority?: boolean;
  variant?: "grid" | "row";
};

export function HotelCard({ hotel, query, priority = false, variant = "grid" }: Props) {
  const params = new URLSearchParams();
  if (query) {
    params.set("checkin", query.checkin);
    params.set("checkout", query.checkout);
    params.set("adults", String(query.adults));
    params.set("children", String(query.children));
    params.set("rooms", String(query.rooms));
  }
  const href = `/hotel/${hotel.slug}${params.toString() ? `?${params.toString()}` : ""}`;
  const image = hotel.images[0] ?? { url: "/images/hotel-city.jpg", alt: hotel.name };
  const stars = Array.from({ length: hotel.stars });

  const badges = (
    <div className="absolute left-3 top-3 z-10 flex flex-wrap gap-1.5">
      <span className="rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-bold text-ink shadow-sm">
        {typeLabel(hotel.type)}
      </span>
      {hotel.source === "osm" ? (
        <span className="rounded-full bg-gold/95 px-2.5 py-1 text-[11px] font-bold text-ink shadow-sm">
          OSM
        </span>
      ) : null}
      {hotel.beachfront ? (
        <span className="rounded-full bg-teal-dark px-2.5 py-1 text-[11px] font-bold text-white shadow-sm">
          Giáp biển
        </span>
      ) : null}
    </div>
  );

  if (variant === "row") {
    return (
      <article className="group card card-hover overflow-hidden md:flex">
        <div className="relative aspect-[4/3] shrink-0 overflow-hidden bg-sand md:aspect-auto md:min-h-[214px] md:w-[300px]">
          <Link href={href} className="absolute inset-0 z-0" aria-label={hotel.name}>
            <Image
              src={image.url}
              alt={image.alt}
              fill
              priority={priority}
              sizes="(max-width: 768px) 100vw, 300px"
              className="object-cover transition duration-500 group-hover:scale-105"
            />
          </Link>
          {badges}
          {image.isIllustrative ? (
            <span className="absolute bottom-3 left-3 z-10 rounded-full bg-navy/75 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
              Ảnh minh họa
            </span>
          ) : null}
          <FavoriteButton hotelId={hotel.id} className="absolute right-3 top-3 z-20" />
        </div>

        <div className="flex min-w-0 flex-1 flex-col p-4 md:p-5">
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">
              <span className="inline-flex items-center gap-1">
                <Icon name="mapPin" size={13} />
                {hotel.destination.name}
              </span>
              <span className="text-line">·</span>
              <span>{distanceFromCenter(hotel.distanceToCenterKm)}</span>
            </div>

            <Link href={href}>
              <h3 className="mt-1 line-clamp-2 font-display text-xl font-extrabold leading-snug text-ink transition group-hover:text-teal-dark">
                {hotel.name}
              </h3>
            </Link>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-0.5 text-gold-dark">
                {stars.map((_, index) => (
                  <Icon key={index} name="star" size={12} />
                ))}
              </span>
              {hotel.reviewCount > 0 ? (
                <>
                  <span className="rounded-md bg-teal-dark px-1.5 py-0.5 text-[11px] font-bold text-white">
                    {hotel.rating.toFixed(1)}
                  </span>
                  <span className="text-xs font-bold text-ink">{scoreLabel(hotel.rating)}</span>
                  <span className="text-xs text-muted">({hotel.reviewCount} đánh giá)</span>
                </>
              ) : (
                <span className="chip chip-teal">Mới · Chưa có đánh giá</span>
              )}
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {hotel.amenities.slice(0, 4).map((amenity) => (
                <span key={amenity} className="chip">
                  {amenity}
                </span>
              ))}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-line pt-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                {hotel.freeCancellation ? (
                  <span className="inline-flex items-center gap-1 text-teal-dark">
                    <Icon name="check" size={13} />
                    Hủy miễn phí
                  </span>
                ) : null}
                {hotel.breakfastIncluded ? (
                  <span className="inline-flex items-center gap-1 text-gold-dark">
                    <Icon name="coffee" size={13} />
                    Bữa sáng
                  </span>
                ) : null}
              </div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="text-xs text-muted">từ</span>
                <span className="font-display text-2xl font-extrabold text-ink">{vnd(hotel.priceFrom)}</span>
                <span className="text-xs text-muted">/ đêm</span>
              </div>
              <div className="flex items-center gap-2">
                {hotel.originalPriceFrom > hotel.priceFrom ? (
                  <span className="text-xs text-muted line-through">{shortVnd(hotel.originalPriceFrom)}</span>
                ) : null}
                <span className="text-[10px] text-muted">chưa gồm thuế/phí</span>
              </div>
            </div>
            <Link href={href} className="btn btn-primary btn-sm gap-1.5">
              Xem chỗ trống
              <Icon name="arrowRight" size={15} />
            </Link>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className="group card card-hover flex min-w-0 flex-col overflow-hidden">
      <div className="relative aspect-[4/3] overflow-hidden bg-sand">
        <Link href={href} className="absolute inset-0 z-0" aria-label={hotel.name}>
          <Image
            src={image.url}
            alt={image.alt}
            fill
            priority={priority}
            sizes="(max-width: 768px) 100vw, (max-width: 1200px) 33vw, 25vw"
            className="object-cover transition duration-500 group-hover:scale-105"
          />
        </Link>
        {badges}
        {image.isIllustrative ? (
          <span className="absolute bottom-3 left-3 z-10 rounded-full bg-navy/75 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
            Ảnh minh họa
          </span>
        ) : null}
        <FavoriteButton hotelId={hotel.id} className="absolute right-3 top-3 z-20" />
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-muted">
          <Icon name="mapPin" size={13} />
          {hotel.destination.name} · {distanceFromCenter(hotel.distanceToCenterKm)}
        </div>
        <Link href={href}>
          <h3 className="mt-1 line-clamp-2 font-display text-lg font-extrabold leading-snug text-ink transition group-hover:text-teal-dark">
            {hotel.name}
          </h3>
        </Link>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="flex items-center gap-0.5 text-gold-dark">
            {stars.map((_, index) => (
              <Icon key={index} name="star" size={11} />
            ))}
          </span>
          {hotel.reviewCount > 0 ? (
            <>
              <span className="rounded-md bg-teal-dark px-1.5 py-0.5 text-[11px] font-bold text-white">
                {hotel.rating.toFixed(1)}
              </span>
              <span className="font-semibold text-ink">{scoreLabel(hotel.rating)}</span>
              <span className="text-muted">({hotel.reviewCount})</span>
            </>
          ) : (
            <span className="chip chip-teal">Mới · Chưa có đánh giá</span>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {hotel.amenities.slice(0, 3).map((amenity) => (
            <span key={amenity} className="chip">
              {amenity}
            </span>
          ))}
        </div>

        {/* Pinned to the bottom so the price and button line up across cards of different heights. */}
        <div className="mt-auto pt-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold">
              {hotel.freeCancellation ? (
                <span className="inline-flex items-center gap-1 text-teal-dark">
                  <Icon name="check" size={13} />
                  Hủy miễn phí
                </span>
              ) : (
                <span className="text-muted">Không hoàn tiền</span>
              )}
            </div>
            <div className="mt-0.5 flex items-baseline gap-1 whitespace-nowrap">
              <span className="font-display text-lg font-extrabold text-ink">{vnd(hotel.priceFrom)}</span>
              <span className="text-[11px] text-muted">/ đêm</span>
            </div>
            {hotel.originalPriceFrom > hotel.priceFrom ? (
              <span className="block text-[11px] text-muted line-through">{shortVnd(hotel.originalPriceFrom)}</span>
            ) : null}
          </div>
          {/* Own row so it never overlaps the price, whatever the card width or price length. */}
          <Link href={href} className="btn btn-outline btn-sm mt-3 w-full">
            Xem chỗ trống
          </Link>
        </div>
      </div>
    </article>
  );
}
