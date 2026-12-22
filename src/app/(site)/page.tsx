import Image from "next/image";
import Link from "next/link";
import { SearchBar } from "@/components/search-bar";
import { HotelCard } from "@/components/hotel-card";
import { Icon, type IconName } from "@/components/icons";
import { destinations, getFeaturedHotels, loadHotels } from "@/lib/data";
import { defaultSearchQuery } from "@/lib/search";
import { shortVnd } from "@/lib/format";

export const dynamic = "force-dynamic";

const VALUE_PROPS: { title: string; body: string; icon: IconName }[] = [
  {
    title: "Giá rõ ràng",
    body: "Giá phòng, thuế và phí hiển thị đầy đủ trước khi bạn đặt.",
    icon: "creditCard",
  },
  {
    title: "Hủy theo chính sách rõ ràng",
    body: "Hoàn 100% khi hủy trước 48 giờ và 50% trước 24 giờ, với hạng phòng cho phép hoàn tiền.",
    icon: "calendarCheck",
  },
  {
    title: "Đưa đón sân bay",
    body: "Thêm xe đưa đón vào cùng đơn đặt phòng, giá cố định theo tuyến, thanh toán một lần.",
    icon: "car",
  },
];

export default async function HomePage() {
  // The catalogue barely changes, and every visit used to re-read it from the database.
  const hotels = await loadHotels({ maxAgeMs: 30_000 });
  const initial = defaultSearchQuery();
  const featured = getFeaturedHotels(hotels, 8);
  const totalReviews = hotels.reduce((sum, hotel) => sum + (hotel.reviews.length || 8), 0);
  const popularDestinations = destinations.slice(0, 6).map((destination) => {
    const list = hotels.filter((item) => item.destination.slug === destination.slug);
    return {
      ...destination,
      image: list[0]?.images[0],
      count: list.length,
      minPrice: list.length > 0 ? Math.min(...list.map((hotel) => hotel.priceFrom)) : 0,
    };
  });

  return (
    <>
      <section className="relative isolate bg-navy text-white">
        <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
          <Image src="/images/hero.jpg" alt="" fill priority sizes="100vw" className="object-cover opacity-45" />
          <div className="absolute inset-0 bg-gradient-to-r from-navy via-navy/85 to-navy/30" />
        </div>
        <div className="container-page relative py-14 lg:py-20">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white/85 ring-1 ring-white/15">
            Đặt phòng · Đưa đón sân bay
          </span>
          <h1 className="mt-4 max-w-3xl font-display text-4xl font-extrabold leading-[1.05] sm:text-5xl lg:text-6xl">
            Chỗ nghỉ tốt, giá hợp lý,
            <br className="hidden sm:block" /> cho mọi hành trình.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-white/75">
            Tìm khách sạn, resort, căn hộ và homestay trên khắp Việt Nam. So sánh giá, chọn phòng
            phù hợp và đặt chỗ chỉ trong vài phút.
          </p>
          <div className="mt-8 max-w-6xl">
            <SearchBar destinations={destinations} initial={initial} />
          </div>
          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/75">
            <span><strong className="text-white">{hotels.length}</strong> chỗ nghỉ</span>
            <span><strong className="text-white">{destinations.length}</strong> điểm đến</span>
            <span><strong className="text-white">{totalReviews}</strong> đánh giá</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-4 text-xs font-semibold text-white/70">
            <span className="inline-flex items-center gap-1.5"><Icon name="check" size={14} className="text-teal" /> Hoàn tiền khi hủy sớm</span>
            <span className="inline-flex items-center gap-1.5"><Icon name="shield" size={14} className="text-teal" /> Giữ phòng trong lúc thanh toán</span>
            <span className="inline-flex items-center gap-1.5"><Icon name="car" size={14} className="text-teal" /> Đưa đón sân bay cùng đặt phòng</span>
          </div>
        </div>
      </section>

      <section className="container-page py-14">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker">Được chọn nhiều</p>
            <h2 className="section-title mt-1">Chỗ nghỉ nổi bật</h2>
          </div>
          <Link href="/search" className="btn btn-outline btn-sm">
            Xem tất cả
          </Link>
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {featured.map((hotel) => (
            <HotelCard key={hotel.id} hotel={hotel} query={initial} />
          ))}
        </div>
      </section>

      <section className="bg-sand py-14">
        <div className="container-page">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="kicker">Điểm đến</p>
              <h2 className="section-title mt-1">Khám phá Việt Nam</h2>
            </div>
            <Link href="/search" className="btn btn-outline btn-sm">
              Tất cả điểm đến
            </Link>
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {popularDestinations.map((destination) => (
              <Link
                key={destination.slug}
                href={`/search?destination=${destination.slug}`}
                className="group relative h-52 overflow-hidden rounded-2xl bg-navy"
              >
                {destination.image ? (
                  <Image
                    src={destination.image.url}
                    alt={destination.name}
                    fill
                    sizes="(max-width: 768px) 100vw, 33vw"
                    className="object-cover opacity-70 transition duration-500 group-hover:scale-105"
                  />
                ) : null}
                <div className="absolute inset-0 bg-gradient-to-t from-navy/90 via-navy/20 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-4 text-white">
                  <p className="text-xs font-semibold text-white/75">{destination.region}</p>
                  <h3 className="font-display text-2xl font-extrabold">{destination.name}</h3>
                  <p className="mt-1 text-sm text-white/80">
                    {destination.count} chỗ nghỉ · từ {shortVnd(destination.minPrice)}/đêm
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="container-page py-14">
        <div className="grid gap-4 md:grid-cols-3">
          {VALUE_PROPS.map((item) => (
            <div key={item.title} className="card p-6">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-teal/10 text-teal-dark">
                <Icon name={item.icon} size={22} />
              </span>
              <h3 className="mt-4 font-display text-lg font-extrabold">{item.title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-page pb-14">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="relative overflow-hidden rounded-2xl bg-navy p-7 text-white">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-gold">Ưu đãi theo mùa · minh họa</p>
            <h2 className="mt-2 font-display text-2xl font-extrabold">Các chiến dịch theo mùa</h2>
            <p className="mt-2 max-w-md text-sm text-white/75">
              Tết Nguyên Đán, Giáng Sinh, Black Friday và nhiều chiến dịch khác. Nội dung minh họa, chưa áp vào giá đặt phòng.
            </p>
            <Link href="/deals" className="btn btn-primary mt-5">
              Xem ưu đãi
            </Link>
          </div>
          <div className="relative overflow-hidden rounded-2xl bg-sand p-7">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal-dark">Genius · minh họa</p>
            <h2 className="mt-2 font-display text-2xl font-extrabold">Chương trình khách hàng thân thiết</h2>
            <p className="mt-2 max-w-md text-sm text-muted">
              Ba cấp Genius mô tả các ưu đãi dự kiến. Nội dung minh họa, chưa áp vào giá đặt phòng.
            </p>
            <Link href="/genius" className="btn btn-dark mt-5">
              Khám phá Genius
            </Link>
          </div>
        </div>
      </section>

      <section className="container-page pb-16">
        <div className="relative overflow-hidden rounded-3xl bg-navy text-white">
          <div className="grid lg:grid-cols-2">
            <div className="p-8 lg:p-12">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-gold">Dành cho host</p>
              <h2 className="mt-2 font-display text-3xl font-extrabold">Đăng chỗ nghỉ của bạn trên SmartBook</h2>
              <p className="mt-3 max-w-lg text-sm leading-6 text-white/75">
                Tạo property, cấu hình phòng, giá, chính sách và theo dõi booking trong một dashboard duy nhất.
                Quy trình onboarding nhiều bước, lưu nháp tự động.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Link href="/host/onboarding" className="btn btn-primary">
                  Bắt đầu đăng chỗ nghỉ
                </Link>
                <Link href="/host" className="btn btn-outline border-white/25! bg-white/10! text-white!">
                  Xem host dashboard
                </Link>
              </div>
            </div>
            <div className="relative min-h-64">
              <Image src="/images/lobby.jpg" alt="SmartBook host" fill sizes="(max-width: 1024px) 100vw, 50vw" className="object-cover opacity-80" />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
