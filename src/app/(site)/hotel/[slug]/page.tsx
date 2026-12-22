import type { Metadata } from "next";
import { stayLimitError } from "@/lib/format";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RoomTable } from "@/components/room-table";
import { ScoreBadge } from "@/components/score-badge";
import { FavoriteButton } from "@/components/favorite-button";
import { HotelGallery } from "@/components/hotel-gallery";
import { ShareButton } from "@/components/share-button";
import { OsmMap } from "@/components/osm-map";
import { HotelJsonLd } from "@/components/hotel-json-ld";
import { Icon, amenityIcon } from "@/components/icons";
import { loadHotelBySlug } from "@/lib/data";
import { getRoomAvailability, hasDatabase } from "@/lib/db";
import { parseSearchQuery } from "@/lib/search";
import { AlternativesPanel, dateLabel } from "@/components/alternatives-panel";
import { nightlyAround } from "@/lib/alternatives";
import { suggestDates } from "@/lib/alternatives-plan";
import { roomOffer, stayParams } from "@/lib/room-selection";
import {
  distanceFromCenter,
  formatDate,
  imageCredit,
  scoreLabel,
  todayISO,
  typeLabel,
  vnd,
} from "@/lib/format";

type Params = Promise<{ slug: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const hotel = await loadHotelBySlug(slug);
  if (!hotel) {
    return { title: "Không tìm thấy chỗ nghỉ", robots: { index: false, follow: false } };
  }

  const description = `${hotel.description.replace(/\s+/g, " ").slice(0, 150)}…`;
  const image = hotel.images[0]?.url ?? "/images/hero.jpg";
  return {
    title: hotel.name,
    description,
    alternates: { canonical: `/hotel/${hotel.slug}` },
    openGraph: {
      type: "website",
      title: hotel.name,
      description,
      url: `/hotel/${hotel.slug}`,
      images: [{ url: image, alt: hotel.images[0]?.alt ?? hotel.name }],
    },
    twitter: {
      card: "summary_large_image",
      title: hotel.name,
      description,
      images: [image],
    },
  };
}

export default async function HotelPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const hotel = await loadHotelBySlug(slug);
  if (!hotel) notFound();
  const query = parseSearchQuery(sp);
  const limit = stayLimitError(query.checkin, query.checkout);
  if (limit) {
    return (
      <div className="container-page py-8">
        <p role="alert" className="mb-4 font-semibold text-coral-dark">{limit.message}</p>
        <Link href="/search" className="btn btn-outline btn-sm">Chọn lại ngày</Link>
      </div>
    );
  }
  let roomAvailability: Record<string, number> | null = null;
  if (hasDatabase()) {
    try {
      roomAvailability = await getRoomAvailability(hotel.id, query.checkin, query.checkout);
    } catch (error) {
      console.error("[hotel] availability lookup failed:", error);
    }
  }
  const offer = roomOffer(hotel.rooms, query.rooms, query.adults + query.children, roomAvailability);
  // BR-03: nothing is free for these dates, so look at the days around them.
  let dateLinks: { href: string; label: string; note?: string }[] = [];
  if (!offer && roomAvailability !== null) {
    try {
      const nightly = await nightlyAround(hotel.id, query.checkin, query.checkout);
      dateLinks = suggestDates({
        nightly, checkin: query.checkin, checkout: query.checkout, today: todayISO(),
        ok: (available) => roomOffer(hotel.rooms, query.rooms, query.adults + query.children, available) !== null,
      }).map((item) => ({
        href: `/hotel/${hotel.slug}?${stayParams({ ...query, checkin: item.checkin, checkout: item.checkout })}#rooms`,
        label: dateLabel(item.checkin, item.checkout),
        note: item.shift > 0 ? `+${item.shift} ngày` : `${item.shift} ngày`,
      }));
    } catch (error) {
      console.error("[hotel] alternatives failed:", error);
    }
  }
  const reviews = hotel.reviews.slice(0, 4);
  const locationScore = Math.min(10, hotel.rating + 0.4);
  const cleanlinessScore = Math.min(10, hotel.rating + 0.1);
  const serviceScore = Math.min(10, hotel.rating + 0.15);
  const valueScore = Math.max(6, hotel.rating - 0.1);
  const subscores: [string, number][] = [
    ["Vị trí", locationScore],
    ["Sạch sẽ", cleanlinessScore],
    ["Dịch vụ", serviceScore],
    ["Đáng giá", valueScore],
  ];
  const tabs = [
    ["Tổng quan", "#overview"],
    ["Tiện nghi", "#amenities"],
    ["Vị trí", "#location"],
    ["Đánh giá", "#reviews"],
    ["Phòng trống", "#rooms"],
  ];

  return (
    <div className="container-page py-6">
      <HotelJsonLd hotel={hotel} />
      <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
        <Link href="/" className="hover:text-teal">Trang chủ</Link>
        <span>/</span>
        <Link href="/search" className="hover:text-teal">Việt Nam</Link>
        <span>/</span>
        <Link href={`/search?destination=${hotel.destination.slug}`} className="hover:text-teal">
          {hotel.destination.name}
        </Link>
        <span>/</span>
        <span className="font-semibold text-ink">{hotel.name}</span>
      </nav>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="chip">{typeLabel(hotel.type)}</span>
            {hotel.source === "osm" ? (
              <a
                href={hotel.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="chip chip-gold"
                title="Tên, địa chỉ và toạ độ từ OpenStreetMap (ODbL)"
              >
                Dữ liệu OSM · ODbL
              </a>
            ) : null}
            {hotel.beachfront ? <span className="chip chip-teal">Giáp biển</span> : null}
            <span className="text-sm text-gold-dark">{"★".repeat(hotel.stars)}</span>
          </div>
          <h1 className="mt-2 font-display text-3xl font-extrabold sm:text-4xl">{hotel.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {hotel.address} · {distanceFromCenter(hotel.distanceToCenterKm, hotel.destination.name)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <FavoriteButton hotelId={hotel.id} />
            <ShareButton title={hotel.name} />
          </div>
          <ScoreBadge score={hotel.rating} count={hotel.reviewCount} size="lg" />
          <a href="#rooms" className="btn btn-primary hidden sm:inline-flex">
            Đặt ngay
          </a>
        </div>
      </div>

      <nav
        className="relative mt-5 flex flex-wrap gap-1 rounded-xl border border-line bg-white/95 p-1 shadow-sm backdrop-blur md:sticky md:top-[68px] md:z-30 md:flex-nowrap md:overflow-x-auto"
        aria-label="Mục lục chỗ nghỉ"
      >
        {tabs.map(([label, href], index) => (
          <a
            key={href}
            href={href}
            className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition ${
              index === 0 ? "bg-teal/10 text-teal-dark" : "text-muted hover:bg-sand hover:text-ink"
            }`}
          >
            {label}
          </a>
        ))}
      </nav>

      <HotelGallery images={hotel.images} hotelName={hotel.name} />

      <div className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
        <span>{imageCredit(hotel.images[0])}</span>
        {hotel.images[0]?.sourceUrl?.startsWith("http") ? (
          <a href={hotel.images[0].sourceUrl} target="_blank" rel="noreferrer" className="font-semibold text-teal-dark hover:underline">
            Nguồn ảnh
          </a>
        ) : null}
        {hotel.attribution ? <span>· {hotel.attribution}</span> : null}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-8">
          <section id="overview" className="card scroll-mt-40 p-5">
            <h2 className="font-display text-xl font-extrabold">Điểm nổi bật</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {hotel.highlights.map((highlight) => (
                <span key={highlight} className="chip chip-teal">
                  {highlight}
                </span>
              ))}
            </div>
            <p className="mt-4 text-sm leading-7 text-muted">{hotel.description}</p>
          </section>

          <section id="amenities" className="card scroll-mt-40 p-5">
            <h2 className="font-display text-xl font-extrabold">Tiện nghi</h2>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {hotel.amenities.map((amenity) => (
                <div key={amenity} className="flex items-center gap-2 rounded-lg bg-sand px-3 py-2 text-sm">
                  <Icon name={amenityIcon(amenity)} size={16} className="shrink-0 text-teal-dark" />
                  {amenity}
                </div>
              ))}
            </div>
          </section>

          <section id="location" className="card scroll-mt-40 p-5">
            <h2 className="font-display text-xl font-extrabold">Vị trí</h2>
            <OsmMap
              lat={hotel.lat}
              lng={hotel.lng}
              zoom={15}
              title={`Bản đồ vị trí ${hotel.name}`}
              label={hotel.name}
              subLabel={hotel.address}
              className="mt-3 h-64"
            />
            <p className="mt-2 text-xs text-muted">
              {hotel.address} · Vị trí được đánh giá {locationScore.toFixed(1)}/10. Bản đồ tải từ
              OpenStreetMap và có thể bị chặn nếu trình duyệt không có kết nối.
            </p>
          </section>

          <section id="reviews" className="card scroll-mt-40 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-xl font-extrabold">Đánh giá của khách</h2>
              {hotel.reviewCount > 0 ? (
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-teal-dark px-3 py-2 text-lg font-extrabold text-white">
                    {hotel.rating.toFixed(1)}
                  </div>
                  <div>
                    <p className="text-sm font-bold">{scoreLabel(hotel.rating)}</p>
                    <p className="text-xs text-muted">{hotel.reviewCount} đánh giá</p>
                  </div>
                </div>
              ) : (
                <span className="chip chip-teal">Chưa có đánh giá</span>
              )}
            </div>

            {hotel.reviewCount > 0 ? (
              <>
                <div className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-2">
                  {subscores.map(([label, score]) => (
                    <div key={label} className="flex items-center gap-2">
                      <span className="w-16 shrink-0 text-xs font-semibold text-muted">{label}</span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sand">
                        <div className="h-full rounded-full bg-teal" style={{ width: `${score * 10}%` }} />
                      </div>
                      <span className="w-8 text-right text-xs font-bold">{score.toFixed(1)}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {reviews.map((review) => (
                    <article key={review.id} className="rounded-xl bg-sand p-4">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-bold">{review.author}</p>
                        <span className="rounded-md bg-teal-dark px-1.5 py-0.5 text-xs font-bold text-white">
                          {review.score.toFixed(1)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {review.country} · {formatDate(review.stayDate)}
                      </p>
                      <h3 className="mt-2 text-sm font-bold">{review.title}</h3>
                      <p className="mt-1 text-sm leading-6 text-muted">{review.body}</p>
                    </article>
                  ))}
                </div>
                <p className="mt-3 text-xs text-muted">
                  Điểm vị trí {locationScore.toFixed(1)} · Điểm sạch sẽ {cleanlinessScore.toFixed(1)} · Điểm tiện nghi{" "}
                  {Math.max(6, hotel.rating - 0.2).toFixed(1)}
                </p>
              </>
            ) : (
              <p className="mt-4 rounded-xl bg-sand p-4 text-sm leading-6 text-muted">
                Chỗ nghỉ mới được đăng và chưa có đánh giá từ khách. Hãy đặt phòng và chia sẻ trải nghiệm
                đầu tiên.
              </p>
            )}
          </section>

          <section className="card p-5">
            <h2 className="font-display text-xl font-extrabold">Quy tắc chung</h2>
            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-bold">Nhận phòng</dt>
                <dd className="text-muted">Từ {hotel.policies.checkIn}</dd>
              </div>
              <div>
                <dt className="font-bold">Trả phòng</dt>
                <dd className="text-muted">Trước {hotel.policies.checkOut}</dd>
              </div>
              <div>
                <dt className="font-bold">Trẻ em</dt>
                <dd className="text-muted">{hotel.policies.children}</dd>
              </div>
              <div>
                <dt className="font-bold">Vật nuôi</dt>
                <dd className="text-muted">{hotel.policies.pets}</dd>
              </div>
              <div>
                <dt className="font-bold">Thanh toán</dt>
                <dd className="text-muted">{hotel.policies.payment}</dd>
              </div>
              <div>
                <dt className="font-bold">Hủy</dt>
                <dd className="text-muted">
                  {hotel.freeCancellation ? "Hủy miễn phí tùy hạng phòng" : "Theo điều kiện từng hạng phòng"}
                </dd>
              </div>
            </dl>
          </section>
        </div>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="card p-5">
            {offer ? (
              <>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">Giá từ</p>
                <p className="mt-1 text-2xl font-extrabold">{vnd(offer.price)}</p>
                <p className="text-xs text-muted">/ phòng / đêm · chưa gồm thuế/phí</p>
              </>
            ) : (
              <p className="rounded-lg bg-coral/10 px-3 py-2 text-xs font-semibold text-coral-dark">
                Không có hạng phòng phù hợp với số phòng và số khách đã chọn.
              </p>
            )}
            <div className="mt-4 rounded-xl bg-sand p-3 text-sm">
              <p className="font-bold">{formatDate(query.checkin)} → {formatDate(query.checkout)}</p>
              <p className="mt-1 text-xs text-muted">
                {query.adults + query.children} khách · {query.rooms} phòng
              </p>
            </div>
            <a href="#rooms" className="btn btn-primary mt-4 w-full">
              Xem phòng trống
            </a>
            <Link href={`/transfer/${hotel.slug}`} className="btn btn-outline mt-2 w-full" data-testid="transfer-link">
              Chỉ đặt xe đưa đón
            </Link>
            <div className="mt-3 space-y-1.5 rounded-xl bg-sand/70 p-3 text-[11px] text-muted">
              <p className="flex items-center gap-2">
                <Icon name="check" size={13} className="text-teal-dark" />
                Hủy miễn phí tùy hạng phòng
              </p>
              <p className="flex items-center gap-2">
                <Icon name="creditCard" size={13} className="text-teal-dark" />
                Thanh toán trực tuyến một lần
              </p>
              <p className="flex items-center gap-2">
                <Icon name="clock" size={13} className="text-teal-dark" />
                Giữ phòng 10 phút khi thanh toán
              </p>
            </div>
          </div>
        </aside>
      </div>

      <section id="rooms" className="mt-12 scroll-mt-40">
        {!offer && roomAvailability !== null ? <AlternativesPanel dates={dateLinks} rooms={[]} /> : null}
        <RoomTable
          key={`${hotel.id}:${stayParams(query)}`}
          hotel={hotel}
          query={query}
          availability={roomAvailability}
        />
      </section>
    </div>
  );
}
