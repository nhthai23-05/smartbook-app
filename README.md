# SmartBook

Nền tảng đặt phòng và quản lý chỗ nghỉ cho đồ án môn học **Phân tích & Thiết kế Hệ thống Thông tin (IT3120)**.

> Đây là sản phẩm **original**, lấy cảm hứng từ các pattern UX/IA đã khảo sát (search + faceted filter, hotel detail, room/rate table, host onboarding). Không chứa mã, ảnh, nội dung hay dữ liệu của Booking.com.

## Tính năng

### Customer
- Tìm kiếm theo điểm đến, ngày, số khách/phòng; **lọc theo tồn kho thực tế từng đêm**.
- Faceted filter, sort, pagination; giá “từ” phản ánh hạng phòng còn trống cho ngày đã chọn.
- Chi tiết chỗ nghỉ: gallery lightbox, tiện nghi, review, bản đồ OpenStreetMap thật, chính sách.
- Bảng phòng hiển thị hết phòng/còn phòng theo ngày; tính giá + thuế/phí.
- Đăng ký/đăng nhập, đặt nhiều loại phòng trong một booking, giữ phòng 10 phút (Redis) trong lúc xác nhận, idempotency và chống overbooking, xem/hủy booking (cả hủy từng phòng) tại `/account`.
- Đánh giá sau khi trả phòng (một review/booking), favorites đọc dữ liệu DB.

### Host
- Onboarding 7 bước ghi đầy đủ property, phòng, tiện nghi, ảnh, chính sách vào DB trong một transaction.
- Listing tạo hotel **draft** + room_types + rate_plans + images; admin duyệt mới xuất hiện công khai.
- Dashboard/properties/reservations/calendar/analytics đọc DB thật; sửa giá/tồn kho, pause/resume, xóa khi nháp/bị từ chối.
- Calendar đóng/mở lưu `calendar_days` và chặn booking ngay qua engine tồn kho.

### Admin
- Dashboard KPI đọc DB: chỗ nghỉ, booking, doanh thu, người dùng, review, hồ sơ chờ duyệt.
- Duyệt/từ chối/tạm dừng chỗ nghỉ host; hủy booking; đổi vai người dùng; ẩn/hiện review.
- Audit log cho thao tác quản trị.
- Open dataset TidyTuesday chỉ còn là khối **tham chiếu** được label rõ, không trộn với KPI vận hành.

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript
- Tailwind CSS v4
- Supabase Postgres (server-side qua `DATABASE_URL`)
- Redis giữ phòng có TTL (`REDIS_URL`); dev không có Redis thì dùng bộ nhớ trong process
- Thanh toán trực tuyến qua cổng VNPay (sandbox) hoặc cổng giả lập khi dev/test; callback idempotent, hoàn tiền ghi vào bảng `refunds`
- Xe đưa đón: booking gồm item phòng và item xe (`booking_items.item_type`), giá cố định theo tuyến, đối tác tự điều xe/tài xế tại `/partner`, admin quản lý đối tác và giá tại `/admin/transport`
- Auth first-party: mật khẩu scrypt, session token hash trong DB, cookie HttpOnly
- Ảnh: generated originals (ImageGen) + ảnh CC từ Wikimedia Commons

## Chạy local

```bash
npm install
npm run db:migrate
npm run dev
```

Mở http://localhost:3000.

### Biến môi trường

`.env.local` (đã gitignore) cần:

- `DATABASE_URL` — Supabase Session pooler.
- `REDIS_URL` — Redis giữ phòng (bắt buộc ở production; thiếu thì booking trả 503).
- `CRON_SECRET` — bí mật cho `POST /api/internal/hold-sweep` khi không có server chạy lâu dài (serverless).
- `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` — thông tin merchant VNPay; để trống thì dev dùng trang ngân hàng giả lập `/payment/mock`. Production thiếu cấu hình và không đặt `PAYMENT_PROVIDER=mock` thì thanh toán trả 503. IPN: `<site>/api/payments/vnpay/ipn`, return URL: `<site>/api/payments/return`. Phần gọi VNPay chưa được thử trên sandbox thật.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` — tùy chọn, gửi email thật (ví dụ Gmail với mật khẩu ứng dụng).
- `VNPAY_PAYMENT_URL`, `VNPAY_API_URL`, `PAYMENT_PROVIDER`, `MOCK_PAYMENT_SECRET` — tùy chọn, xem `.env.example`.
- `NEXT_PUBLIC_SUPABASE_URL` — URL project (hiện chưa dùng cho Auth vì anon key trống).
- `NEXT_PUBLIC_SITE_URL` — URL công khai dùng cho canonical/OG/sitemap (mặc định `http://localhost:3000`).
- `SMARTBOOK_DEMO_ADMIN_EMAIL`, `SMARTBOOK_DEMO_ADMIN_PASSWORD` — tài khoản admin demo local.
- `SMARTBOOK_DEMO_HOST_EMAIL`, `SMARTBOOK_DEMO_HOST_PASSWORD` — tài khoản host demo local (sở hữu listing Sông Hàn).

Khi có `NEXT_PUBLIC_SUPABASE_ANON_KEY`, có thể thay lớp session first-party bằng Supabase Auth mà không đổi schema nghiệp vụ.

### Tạo/đặt lại mật khẩu tài khoản

```bash
AUTH_EMAIL=admin@smartbook.vn AUTH_PASSWORD='...' AUTH_ROLE=admin npm run auth:set-password
```

Script hash mật khẩu bằng scrypt và thu hồi session cũ của tài khoản.

## Dữ liệu & migration

- `supabase/migrations/0001_schema.sql` — schema gốc.
- `0002_auth_sessions.sql` — session auth.
- `0003_rls_hardening.sql` — bỏ policy demo, chặn browser role đọc bảng cá nhân.
- `0004`–`0007` — tồn kho, idempotency, hủy booking, event log, email outbox.
- `0008`–`0009` — host product liên kết hotel/room_types, audit log.
- `0010`–`0012` — moderation review, review gắn user/booking, thống kê review hiển thị.
- `0013` — `booking_items` (nhiều phòng/booking, trạng thái từng dòng), trạng thái booking theo báo cáo (`pending_payment`, `confirmed`, `partially_cancelled`, `cancelled`, `expired`, `unfulfillable`, `completed`), `expires_at`, `channel`. Booking `pending` cũ (thanh toán tại chỗ) được chuyển thành `confirmed`.
- `0014` — `payments`, `refunds` (callback idempotent theo `provider_txn_id`, hoàn tiền ghi nhận trong cùng transaction với việc hủy).
- `0015` — xe đưa đón: role `partner`, `partners`, `route_fares`, `vehicles`, `drivers`, `trips`; trigger chặn một xe hoặc tài xế có hai chuyến `ASSIGNED` chồng giờ. Seed một đối tác demo (giấy phép/hợp đồng demo), 4 xe, 3 tài xế và giá cố định cho mọi điểm đến trong dữ liệu.
- `0016` — sự cố và bảo đảm: `incidents` (xe: không có xe, đến muộn, tài xế vắng, khách vắng; phòng: bị đặt trùng), `waitlist` cho khách vãng lai, `hotels.double_booking_count`, `bookings.created_by`, `guest_email` có thể trống (khách tại quầy), `refunds.kind = 'compensation'` và `refunds.incident_id`.
- `0017` — đối soát và chi trả (UC-14): `payout_batches`, `payouts`, `reconciliation_items`, `mock_gateway_ledger` (sổ phía ngân hàng của cổng mô phỏng), `booking_items.payout_id`, `incidents.payout_id`, cờ `reconciled` của thanh toán và hoàn tiền.
- `0018` — gửi thông báo: kênh `sms` cho `notification_outbox`, các cột `subject`, `body`, `provider_ref`, `last_error` và `dedupe_key` (mỗi nhắc lịch chỉ xếp hàng một lần).
- `0019` — `guest_profiles` (thông tin khách chỉ lưu khi đồng ý, rút đồng ý là xóa), `room_allotments` (khai báo số phòng giao cho SmartBook, áp vào `calendar_days.inventory`), `bookings.checked_in_at` và `checked_in_via` (kiosk).
- `supabase/seed.sql` — 144 hotel (120 synthetic + 24 OSM) / 864 phòng / 1.728 rate plan / 1.152 review / 12.000 booking.

```bash
npm run db:migrate      # áp dụng toàn bộ migration
npm run db:validate     # schema + seed trên PGlite
npm run db:import       # import seed rồi áp dụng migration (destructive)
npm run db:sync-stats   # đồng bộ reviewCount/rating/priceFrom trong JSON local
```

Sau `db:import`, chạy lại `auth:set-password` để tạo tài khoản admin.

## SEO, vận hành & kiểm thử

- Metadata động, canonical, Open Graph/Twitter cho trang chỗ nghỉ; search page `noindex`.
- `robots.txt` chặn khu vực riêng; `sitemap.xml` gồm trang tĩnh + 144 chỗ nghỉ + host listing đã duyệt.
- JSON-LD `Hotel` + `BreadcrumbList` trên trang chỗ nghỉ.
- `GET /api/health` trả trạng thái DB, latency, uptime; mọi response có `X-Request-Id` để đối chiếu log.
- Axe audit: public + account/host/admin, 390px và 1440px — 0 violation.

```bash
npm run lint
npm run typecheck
npm run verify                  # lint + typecheck + build
npm run test:smoke              # route/API/security, cần server chạy
npm run test:holds              # hợp đồng kho hold (bộ nhớ + Redis nếu có REDIS_URL)
npm run test:booking-items      # nhiều phòng, hold, hủy từng phòng, backfill migration 0013
npm run test:transfers          # tuyến/giá, báo giá, chuyến, điều xe không trùng giờ, hủy, thanh toán trễ, quy tắc admin
npm run test:transfer-flow      # luồng admin → khách đặt xe và trả tiền → đối tác điều xe → khách thấy tài xế (cần server chạy)
npm run test:incidents          # UC-09/UC-12: chính sách hoàn tiền, xe thay thế, phạt đối tác, phòng thay thế, ai chịu chi phí
npm run test:frontdesk          # UC-06: khách tại quầy, giải phóng giữ chỗ, danh sách chờ
npm run test:finance            # UC-14: đối soát với cổng thanh toán, hoa hồng 10%/15%, tiền phạt, chi trả một lần
npm run test:requirements      # BR-03 gợi ý ngày/phòng khác, BR-08 allotment, BR-10 lưu thông tin khách có đồng ý, BR-12 kiosk nhận phòng
npm run test:requirements-flow  # cả bốn qua HTTP (cần server chạy)
npm run test:notifications     # gửi email (SMTP) và SMS mô phỏng, thử lại có back-off, nhắc lịch đón xe và nhận phòng
npm run test:notifications-flow # bộ hẹn giờ gửi nhắc lịch qua HTTP (cần server chạy và CRON_SECRET)
npm run test:finance-flow       # UC-13/UC-14 qua HTTP: đối soát, duyệt chi trả, báo cáo (cần server chạy)
npm run test:guarantee-flow     # lễ tân, báo phòng không có, admin đề xuất phòng khác, khách đồng ý/hoàn tiền (cần server chạy)
npm run test:payments           # chữ ký VNPay, callback trùng/trễ, hoàn tiền, thử lại hoàn tiền
npm run test:booking-integrity  # idempotency, hold → thanh toán → xác nhận, overbooking đồng thời, hủy, outbox
npm run test:booking-ui         # trình duyệt Chrome headless: chọn 2 loại phòng, giữ phòng, thanh toán thất bại rồi thành công
npm run test:host-flow          # tạo listing → duyệt → calendar → booking → pause/resume
npm run test:admin-flow         # role, moderation, admin cancel, audit
```

Các bài smoke, booking-integrity, host-flow và admin-flow cần môi trường thử nghiệm riêng với tài khoản demo và `DATABASE_URL`; không dùng cơ sở dữ liệu production.

CI sinh kiểu route trước typecheck, chạy build và các bài kiểm thử hồi quy cô lập dưới đây. Bài kiểm luồng demo áp dụng migration trên PGlite trong bộ nhớ và gọi các route với phiên thử giả lập; nó không mở trình duyệt hoặc kết nối Supabase:

```bash
node scripts/test-availability.mjs
node scripts/test-room-quantity.mjs
node scripts/test-booking-confirmation.mjs
node scripts/test-demo-flow.mjs
REDIS_URL=redis://localhost:6379 node scripts/test-holds.mjs
REDIS_URL=redis://localhost:6379 node scripts/test-booking-items.mjs
node scripts/test-payments.mjs
node scripts/test-transfers.mjs
node scripts/test-incidents.mjs
node scripts/test-frontdesk.mjs
```

## Tài khoản demo

- Admin: `admin@smartbook.vn` — mật khẩu trong `SMARTBOOK_DEMO_ADMIN_PASSWORD` ở `.env.local`.
- Host: `host.demo@smartbook.vn` — mật khẩu trong `SMARTBOOK_DEMO_HOST_PASSWORD` ở `.env.local`; sở hữu listing “Sông Hàn Riverside Hotel”.
- Đối tác xe: tạo bằng `AUTH_EMAIL=partner.demo@smartbook.vn AUTH_PASSWORD='...' AUTH_ROLE=partner npm run auth:set-password` (tự gắn vào đối tác demo; dùng `AUTH_PARTNER_ID` để gắn vào đối tác khác). Admin cũng có thể gán một tài khoản có sẵn cho đối tác ở `/admin/transport`.
- Khách: tự đăng ký tại `/login`.

## Giới hạn đã biết

- Thanh toán chạy qua adapter VNPay (chữ ký, IPN, hoàn tiền) nhưng chưa được thử trên sandbox VNPay thật; dev/test dùng cổng giả lập `/payment/mock`.
- Hold hết hạn được đánh dấu `expired` bởi bộ hẹn giờ chạy trong server (`src/instrumentation.ts`, 30 giây/lần) hoặc bởi `POST /api/internal/hold-sweep`.
- Thông báo được đưa vào `notification_outbox` và gửi bởi worker cùng bộ hẹn giờ 30 giây (`src/lib/notifications`). Email cần `SMTP_HOST` và `SMTP_FROM`; thiếu thì email nằm chờ trong hàng đợi. SMS luôn là mô phỏng (ghi log và mã `SIM-SMS-…`), chưa nối nhà cung cấp SMS thật.
- Ảnh host chọn từ thư viện demo; chưa upload Supabase Storage.
- Giao diện chỉ tiếng Việt/VND (không có selector ngôn ngữ/tiền tệ).
- Rate limit đang lưu trong bộ nhớ process; production cần Redis/Upstash hoặc edge limiter.
- Error tracking/APM/backup runbook chưa cấu hình; `/api/health` và `X-Request-Id` là lớp quan sát tối thiểu.
- Chưa có Lighthouse performance budget tự động; cần đo trên môi trường staging với CDN thật.

## Credits & pháp lý

- Ảnh: generated originals + Wikimedia Commons (CC0/CC BY/CC BY-SA) — xem [public/images/CREDITS.md](public/images/CREDITS.md).
- Dữ liệu: synthetic + OpenStreetMap (ODbL) + open data — xem [data/README.md](data/README.md).
- Không scrape, không sao chép ảnh/nội dung/dữ liệu từ Booking.com hoặc nền tảng thương mại khác.
- Chính sách quyền riêng tư, điều khoản và cookie có tại `/legal/privacy`, `/legal/terms`, `/legal/cookies`.
