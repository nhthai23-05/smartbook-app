import { stayLimitError } from "@/lib/format";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BookingForm } from "@/components/booking-form";
import { AlternativesPanel, dateLabel, priceNote } from "@/components/alternatives-panel";
import { BookingSteps } from "@/components/booking-steps";
import { requireUser } from "@/lib/auth-server";
import { getGuestProfile } from "@/lib/guest-profile";
import { loadHotelBySlug } from "@/lib/data";
import { nightlyAround } from "@/lib/alternatives";
import { suggestDates, suggestRooms } from "@/lib/alternatives-plan";
import { getRoomAvailability, hasDatabase } from "@/lib/db";
import { todayISO } from "@/lib/format";
import {
  type Selection,
  decodeSelection,
  selectedCount,
  selectionHref,
  selectionIssue,
  stayParams,
} from "@/lib/room-selection";
import { parseSearchQuery } from "@/lib/search";

type Params = Promise<{ slug: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export const metadata = { title: "Đặt phòng" };

export default async function BookingPage({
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
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  // "sel" lists room:quantity pairs. Older links carry one "room" and a "qty".
  let selection: Selection = decodeSelection(first(sp.sel));
  if (!Object.keys(selection).length) {
    const legacyRoom = first(sp.room);
    const legacyQty = Number(first(sp.qty) ?? first(sp.rooms) ?? 1);
    if (legacyRoom && Number.isInteger(legacyQty) && legacyQty > 0) selection = { [legacyRoom]: legacyQty };
  }
  const query = parseSearchQuery({ ...sp, rooms: String(Math.max(1, selectedCount(selection))) });
  const limit = stayLimitError(query.checkin, query.checkout);
  if (limit) {
    return (
      <div className="container-page py-8">
        <p role="alert" className="mb-4 font-semibold text-coral-dark">{limit.message}</p>
        <Link href="/search" className="btn btn-outline btn-sm">Chọn lại ngày</Link>
      </div>
    );
  }
  const hotelHref = `/hotel/${hotel.slug}?${stayParams(query)}#rooms`;
  if (!Object.keys(selection).length) redirect(hotelHref);
  const items = hotel.rooms
    .filter((room) => (selection[room.id] ?? 0) > 0)
    .map((room) => ({ room, qty: selection[room.id] }));
  if (items.length !== Object.keys(selection).length) notFound();
  const user = await requireUser(selectionHref(hotel.slug, selection, query));
  const profile = hasDatabase() ? await getGuestProfile(user.id).catch(() => null) : null;

  // Recheck after login without reducing the order. The transaction checks again on submit.
  let issue: string | null;
  try {
    const availability = hasDatabase()
      ? await getRoomAvailability(hotel.id, query.checkin, query.checkout)
      : null;
    issue = selectionIssue(hotel.rooms, selection, query, availability);
  } catch (error) {
    console.error("[booking] availability lookup failed:", error);
    issue = "Chưa kiểm tra được số phòng trống. Vui lòng thử lại.";
  }
  if (issue) {
    // BR-03: when the rooms are gone, offer other dates and other room types.
    let dateLinks: { href: string; label: string; note?: string }[] = [];
    let roomLinks: { href: string; label: string; note?: string }[] = [];
    if (hasDatabase()) {
      try {
        const nightly = await nightlyAround(hotel.id, query.checkin, query.checkout);
        const dates = suggestDates({
          nightly, checkin: query.checkin, checkout: query.checkout, today: todayISO(),
          ok: (available) => selectionIssue(hotel.rooms, selection, query, available) === null,
        });
        dateLinks = dates.map((item) => ({
          href: selectionHref(hotel.slug, selection, { ...query, checkin: item.checkin, checkout: item.checkout }),
          label: dateLabel(item.checkin, item.checkout),
          note: item.shift > 0 ? `+${item.shift} ngày` : `${item.shift} ngày`,
        }));
        const availability = await getRoomAvailability(hotel.id, query.checkin, query.checkout);
        roomLinks = suggestRooms({ rooms: hotel.rooms, selection, query, availability }).map((item) => ({
          href: selectionHref(hotel.slug, { [item.roomId]: selectedCount(selection) }, query),
          label: item.name,
          note: priceNote(item.price),
        }));
      } catch (error) {
        console.error("[booking] alternatives failed:", error);
      }
    }
    return (
      <div className="container-page py-6">
        <h1 className="section-title text-2xl">Vui lòng chọn lại phòng</h1>
        <p className="my-4" role="status" data-testid="selection-issue">{issue}</p>
        <Link href={hotelHref} className="btn btn-primary">Xem lại các hạng phòng</Link>
        <AlternativesPanel dates={dateLinks} rooms={roomLinks} />
      </div>
    );
  }

  return (
    <div className="container-page py-6">
      <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
        <Link href="/" className="hover:text-teal">Trang chủ</Link>
        <span>/</span>
        <Link href={hotelHref} className="hover:text-teal">{hotel.name}</Link>
        <span>/</span>
        <span className="font-semibold text-ink">Đặt phòng</span>
      </nav>

      <div className="mt-4">
        <BookingSteps current={1} />
        <h1 className="font-display text-2xl font-extrabold sm:text-3xl">Hoàn tất đặt phòng</h1>
        <p className="mt-1 text-sm text-muted">
          Nhập thông tin khách. Phòng được giữ cho bạn 10 phút để hoàn tất đặt phòng.
        </p>
      </div>

      <div className="mt-6">
        <BookingForm
          hotel={hotel}
          items={items}
          query={query}
          initialName={profile?.fullName ?? user.fullName}
          initialEmail={profile?.email ?? user.email}
          initialPhone={profile?.phone ?? ""}
          hasSavedProfile={Boolean(profile)}
        />
      </div>
    </div>
  );
}
