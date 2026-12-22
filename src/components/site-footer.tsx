import Link from "next/link";
import { Logo } from "./logo";

const COLUMNS = [
  {
    title: "Hỗ trợ",
    links: [
      ["Trung tâm trợ giúp", "/help"],
      ["Quản lý đặt phòng", "/help"],
      ["An toàn & bảo mật", "/help"],
      ["Chính sách hủy", "/help"],
    ],
  },
  {
    title: "Khám phá",
    links: [
      ["Ưu đãi theo mùa", "/deals"],
      ["Genius", "/genius"],
      ["Điểm đến", "/search"],
      ["Khách sạn nổi bật", "/search?sort=rating"],
    ],
  },
  {
    title: "Đối tác",
    links: [
      ["Đăng chỗ nghỉ", "/become-host"],
      ["Kênh chủ nghỉ", "/host"],
      ["Tài khoản", "/account"],
      ["Đăng nhập", "/login"],
    ],
  },
  {
    title: "Về SmartBook",
    links: [
      ["Câu hỏi thường gặp", "/help"],
      ["Điều khoản", "/legal/terms"],
      ["Quyền riêng tư", "/legal/privacy"],
      ["Cookie", "/legal/cookies"],
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-line bg-white">
      <div className="container-page py-12">
        <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-1">
            <Logo size={30} />
            <p className="mt-3 text-sm leading-6 text-muted">
              Đặt khách sạn, resort và homestay, thêm xe đưa đón sân bay, thanh toán một lần.
            </p>
          </div>
          {COLUMNS.map((column) => (
            <div key={column.title}>
              <h3 className="text-sm font-bold text-ink">{column.title}</h3>
              <ul className="mt-3 space-y-2">
                {column.links.map(([label, href]) => (
                  <li key={label}>
                    <Link href={href} className="text-sm text-muted transition hover:text-teal">
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-10 flex flex-col gap-2 border-t border-line pt-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 SmartBook</p>
          <p>
            Dữ liệu bản đồ © OpenStreetMap contributors (ODbL). Ảnh theo giấy phép Creative Commons
            từ Wikimedia Commons, ghi công tại từng trang.
          </p>
        </div>
      </div>
    </footer>
  );
}
