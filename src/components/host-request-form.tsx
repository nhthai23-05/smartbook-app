"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// A customer asks the admin for a host account. The admin reads these details before approving.

const ERRORS: Record<string, string> = {
  invalid_contact_name: "Vui lòng nhập họ tên người liên hệ (2–120 ký tự).",
  invalid_phone: "Số điện thoại chưa đúng. Ví dụ: 0912 345 678.",
  invalid_business_name: "Vui lòng nhập tên chủ sở hữu hoặc doanh nghiệp (2–160 ký tự).",
  invalid_tax_code: "Mã số thuế gồm 10 số, hoặc 10 số kèm 3 số chi nhánh (0123456789-001).",
  invalid_property_name: "Vui lòng nhập tên chỗ nghỉ (2–160 ký tự).",
  invalid_property_type: "Vui lòng chọn loại hình chỗ nghỉ.",
  invalid_city: "Vui lòng nhập tỉnh/thành phố.",
  invalid_address: "Vui lòng nhập địa chỉ chi tiết (ít nhất 5 ký tự).",
  invalid_room_count: "Số phòng phải từ 1 đến 1000.",
  invalid_website: "Website phải bắt đầu bằng http:// hoặc https://.",
  invalid_message: "Ghi chú tối đa 1000 ký tự.",
  request_pending: "Bạn đã có một yêu cầu đang chờ duyệt.",
  already_host: "Tài khoản của bạn đã là host.",
  not_customer: "Chỉ tài khoản khách hàng mới gửi được yêu cầu này.",
  rate_limited: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.",
  unauthorized: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
};

type Props = {
  types: readonly string[];
  cities: string[];
  defaults: { name: string; phone: string };
};

type Values = {
  contactName: string;
  phone: string;
  businessName: string;
  taxCode: string;
  propertyName: string;
  propertyType: string;
  city: string;
  address: string;
  roomCount: string;
  website: string;
  message: string;
};

export function HostRequestForm({ types, cities, defaults }: Props) {
  const router = useRouter();
  const [values, setValues] = useState<Values>({
    contactName: defaults.name,
    phone: defaults.phone,
    businessName: "",
    taxCode: "",
    propertyName: "",
    propertyType: "",
    city: "",
    address: "",
    roomCount: "",
    website: "",
    message: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const set = (key: keyof Values) => (event: { target: { value: string } }) =>
    setValues((current) => ({ ...current, [key]: event.target.value }));

  function problem() {
    if (values.contactName.trim().length < 2) return ERRORS.invalid_contact_name;
    if (!values.phone.trim()) return ERRORS.invalid_phone;
    if (values.businessName.trim().length < 2) return ERRORS.invalid_business_name;
    if (values.propertyName.trim().length < 2) return ERRORS.invalid_property_name;
    if (!values.propertyType) return ERRORS.invalid_property_type;
    if (values.city.trim().length < 2) return ERRORS.invalid_city;
    if (values.address.trim().length < 5) return ERRORS.invalid_address;
    const rooms = Number(values.roomCount);
    if (!Number.isInteger(rooms) || rooms < 1 || rooms > 1000) return ERRORS.invalid_room_count;
    return "";
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = problem();
    if (message) {
      setError(message);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/host-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ ...values, roomCount: Number(values.roomCount) }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(ERRORS[data.error ?? ""] ?? "Không gửi được yêu cầu. Vui lòng thử lại.");
        return;
      }
      router.refresh();
    } catch {
      setError("Không kết nối được máy chủ. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="card space-y-5 p-6" data-testid="host-request-form">
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-display text-lg font-extrabold">Người liên hệ</legend>
        <label>
          <span className="label">Họ và tên *</span>
          <input className="input" value={values.contactName} onChange={set("contactName")} autoComplete="name" data-testid="hr-contact" />
        </label>
        <label>
          <span className="label">Số điện thoại *</span>
          <input className="input" value={values.phone} onChange={set("phone")} inputMode="tel" autoComplete="tel" placeholder="09xx xxx xxx" data-testid="hr-phone" />
        </label>
        <label>
          <span className="label">Chủ sở hữu / doanh nghiệp *</span>
          <input className="input" value={values.businessName} onChange={set("businessName")} placeholder="Tên cá nhân hoặc công ty" data-testid="hr-business" />
        </label>
        <label>
          <span className="label">Mã số thuế (nếu có)</span>
          <input className="input" value={values.taxCode} onChange={set("taxCode")} inputMode="numeric" placeholder="0123456789" data-testid="hr-tax" />
        </label>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 font-display text-lg font-extrabold">Chỗ nghỉ</legend>
        <label>
          <span className="label">Tên chỗ nghỉ *</span>
          <input className="input" value={values.propertyName} onChange={set("propertyName")} data-testid="hr-property" />
        </label>
        <label>
          <span className="label">Loại hình *</span>
          <select className="input" value={values.propertyType} onChange={set("propertyType")} data-testid="hr-type">
            <option value="">Chọn loại hình</option>
            {types.map((type) => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Tỉnh / thành phố *</span>
          <input className="input" list="host-request-cities" value={values.city} onChange={set("city")} data-testid="hr-city" />
          <datalist id="host-request-cities">
            {cities.map((city) => (
              <option key={city} value={city} />
            ))}
          </datalist>
        </label>
        <label>
          <span className="label">Số phòng *</span>
          <input className="input" value={values.roomCount} onChange={(event) => setValues((current) => ({ ...current, roomCount: event.target.value.replace(/\D/g, "").slice(0, 4) }))} inputMode="numeric" data-testid="hr-rooms" />
        </label>
        <label className="sm:col-span-2">
          <span className="label">Địa chỉ chi tiết *</span>
          <input className="input" value={values.address} onChange={set("address")} autoComplete="street-address" data-testid="hr-address" />
        </label>
        <label className="sm:col-span-2">
          <span className="label">Website hoặc trang đang bán phòng (nếu có)</span>
          <input className="input" value={values.website} onChange={set("website")} inputMode="url" placeholder="https://" data-testid="hr-website" />
        </label>
        <label className="sm:col-span-2">
          <span className="label">Ghi chú cho quản trị viên</span>
          <textarea className="input min-h-24" value={values.message} onChange={set("message")} maxLength={1000} data-testid="hr-message" />
        </label>
      </fieldset>

      {error ? (
        <p role="alert" className="rounded-lg bg-coral/10 px-3 py-2 text-sm font-semibold text-coral-dark" data-testid="hr-error">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-primary" disabled={busy} data-testid="hr-submit">
          {busy ? "Đang gửi…" : "Gửi yêu cầu"}
        </button>
        <p className="text-xs text-muted">Quản trị viên sẽ xem xét và phản hồi ngay trên trang này. Bạn chỉ có thể có một yêu cầu đang chờ duyệt.</p>
      </div>
    </form>
  );
}
