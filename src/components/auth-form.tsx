"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { roleHome, type SessionUser } from "@/lib/auth-shared";
import { normalizePhone } from "@/lib/phone";
import { Icon, type IconName } from "./icons";

const BENEFITS: { icon: IconName; title: string; body: string }[] = [
  { icon: "calendarCheck", title: "Đặt phòng nhanh", body: "Thông tin khách được điền sẵn từ tài khoản." },
  { icon: "building", title: "Quản lý chỗ nghỉ", body: "Đăng chỗ nghỉ và theo dõi trạng thái duyệt." },
  {
    icon: "shield",
    title: "Tài khoản được bảo vệ",
    body: "Mật khẩu được mã hóa và mỗi vai trò chỉ dùng được chức năng của mình.",
  },
];

type Field = "fullName" | "email" | "phone" | "password" | "consent" | "form";
type Errors = Partial<Record<Field, string>>;

const MESSAGES = {
  name: "Họ tên cần ít nhất 2 ký tự.",
  email: "Email chưa đúng định dạng.",
  phone: "Số điện thoại chưa đúng. Ví dụ: 0912 345 678.",
  weakPassword: "Mật khẩu cần ít nhất 10 ký tự.",
  consent: "Vui lòng đồng ý với Điều khoản sử dụng và Chính sách quyền riêng tư để tạo tài khoản.",
};

// What the server can answer, and which field it belongs to.
const SERVER_ERRORS: Record<string, { field: Field; text: string }> = {
  invalid_credentials: { field: "form", text: "Email hoặc mật khẩu không đúng." },
  email_taken: { field: "email", text: "Email này đã có tài khoản. Hãy đăng nhập." },
  weak_password: { field: "password", text: MESSAGES.weakPassword },
  invalid_email: { field: "email", text: MESSAGES.email },
  invalid_name: { field: "fullName", text: MESSAGES.name },
  invalid_phone: { field: "phone", text: MESSAGES.phone },
  consent_required: { field: "consent", text: MESSAGES.consent },
  rate_limited: { field: "form", text: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút." },
  database_unavailable: { field: "form", text: "Hệ thống đăng nhập tạm thời không sẵn sàng." },
};

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 text-xs font-semibold text-coral-dark">
      {message}
    </p>
  );
}

export function AuthForm({ nextPath }: { nextPath: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);

  // Put the cursor on the first field that needs fixing, as the native bubbles used to.
  useEffect(() => {
    document.querySelector<HTMLElement>('[data-auth-form] [aria-invalid="true"]')?.focus();
  }, [errors]);

  function switchMode(next: "login" | "register") {
    setMode(next);
    setErrors({});
  }

  function validate(): Errors {
    const found: Errors = {};
    if (mode === "register" && fullName.trim().length < 2) found.fullName = MESSAGES.name;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) found.email = MESSAGES.email;
    if (mode === "register" && !normalizePhone(phone)) found.phone = MESSAGES.phone;
    if (mode === "register" && password.length < 10) found.password = MESSAGES.weakPassword;
    if (mode === "login" && !password) found.password = "Vui lòng nhập mật khẩu.";
    if (mode === "register" && !consent) found.consent = MESSAGES.consent;
    return found;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validate();
    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }
    setErrors({});
    setSubmitting(true);

    try {
      const response = await fetch(`/api/auth/${mode === "login" ? "login" : "register"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "login"
            ? { email, password }
            : { fullName, email, phone: phone.trim(), password, consent },
        ),
      });
      const data = (await response.json().catch(() => ({}))) as {
        user?: SessionUser;
        error?: string;
      };

      if (!response.ok || !data.user) {
        const known = SERVER_ERRORS[data.error ?? ""];
        setErrors(
          known
            ? { [known.field]: known.text }
            : { form: "Không thể đăng nhập lúc này. Vui lòng thử lại." },
        );
        return;
      }

      const target = nextPath !== "/" ? nextPath : roleHome(data.user.role);
      router.push(target);
      router.refresh();
    } catch {
      setErrors({ form: "Không kết nối được máy chủ. Kiểm tra mạng và thử lại." });
    } finally {
      setSubmitting(false);
    }
  }

  function inputProps(field: Field) {
    return {
      "aria-invalid": errors[field] ? (true as const) : undefined,
      "aria-describedby": errors[field] ? `auth-${field}-error` : undefined,
    };
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-8 py-10 lg:grid-cols-[1fr_420px] lg:items-center">
      <section className="hidden lg:block">
        <span className="chip chip-teal">Tài khoản SmartBook</span>
        <h1 className="mt-4 font-display text-4xl font-extrabold leading-tight">
          Một tài khoản cho
          <br />
          mọi hành trình.
        </h1>
        <p className="mt-3 max-w-md text-sm leading-7 text-muted">
          Đăng nhập để đặt phòng, xem lại chuyến đi và quản lý chỗ nghỉ của bạn.
        </p>

        <ul className="mt-7 space-y-4">
          {BENEFITS.map((benefit) => (
            <li key={benefit.title} className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-teal/10 text-teal-dark">
                <Icon name={benefit.icon} size={18} />
              </span>
              <div>
                <p className="text-sm font-bold">{benefit.title}</p>
                <p className="text-xs leading-5 text-muted">{benefit.body}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="card p-6 sm:p-8">
        <div className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-teal text-white">
            <Icon name="book" size={19} />
          </span>
          <p className="font-display text-lg font-extrabold">SmartBook</p>
        </div>

        <div className="mt-5 grid grid-cols-2 rounded-xl bg-sand p-1">
          <button
            type="button"
            onClick={() => switchMode("login")}
            aria-pressed={mode === "login"}
            className={`rounded-lg px-3 py-2 text-sm font-bold transition ${
              mode === "login" ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"
            }`}
          >
            Đăng nhập
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
            aria-pressed={mode === "register"}
            className={`rounded-lg px-3 py-2 text-sm font-bold transition ${
              mode === "register" ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"
            }`}
          >
            Tạo tài khoản
          </button>
        </div>

        <h2 className="mt-5 font-display text-2xl font-extrabold">
          {mode === "login" ? "Chào mừng trở lại" : "Bắt đầu với SmartBook"}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {mode === "login"
            ? "Đăng nhập để tiếp tục hành trình của bạn."
            : "Tạo tài khoản miễn phí để đặt phòng và quản lý chỗ nghỉ."}
        </p>

        <form onSubmit={submit} noValidate data-auth-form className="mt-5 space-y-4">
          {mode === "register" ? (
            <label className="block">
              <span className="label">Họ và tên</span>
              <input
                className="input"
                data-testid="auth-name"
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                autoComplete="name"
                placeholder="Nguyễn Minh Anh"
                maxLength={120}
                {...inputProps("fullName")}
              />
              <FieldError id="auth-fullName-error" message={errors.fullName} />
            </label>
          ) : null}

          <label className="block">
            <span className="label">Email</span>
            <input
              className="input"
              data-testid="auth-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              placeholder="ban@example.com"
              {...inputProps("email")}
            />
            <FieldError id="auth-email-error" message={errors.email} />
          </label>

          {mode === "register" ? (
            <label className="block">
              <span className="label">Số điện thoại</span>
              <input
                className="input"
                data-testid="auth-phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                autoComplete="tel"
                placeholder="09xx xxx xxx"
                {...inputProps("phone")}
              />
              <FieldError id="auth-phone-error" message={errors.phone} />
            </label>
          ) : null}

          <label className="block">
            <span className="label">Mật khẩu</span>
            <div className="relative">
              <input
                className="input pr-16"
                data-testid="auth-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                placeholder={mode === "register" ? "Tối thiểu 10 ký tự" : "Mật khẩu của bạn"}
                maxLength={200}
                {...inputProps("password")}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                aria-pressed={showPassword}
                data-testid="auth-password-toggle"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-xs font-bold text-teal-dark hover:bg-sand"
              >
                {showPassword ? "Ẩn" : "Hiện"}
              </button>
            </div>
            <FieldError id="auth-password-error" message={errors.password} />
          </label>

          {mode === "register" ? (
            <div>
              <label className="flex items-start gap-2 text-sm text-muted">
                <input
                  type="checkbox"
                  data-testid="auth-consent"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                  className="mt-1 h-4 w-4 accent-teal"
                  {...inputProps("consent")}
                />
                <span>
                  Tôi đồng ý với{" "}
                  <Link href="/legal/terms" className="font-semibold text-teal-dark hover:underline">
                    Điều khoản sử dụng
                  </Link>{" "}
                  và{" "}
                  <Link href="/legal/privacy" className="font-semibold text-teal-dark hover:underline">
                    Chính sách quyền riêng tư
                  </Link>
                  .
                </span>
              </label>
              <FieldError id="auth-consent-error" message={errors.consent} />
            </div>
          ) : null}

          {errors.form ? (
            <p role="alert" className="rounded-lg bg-coral/10 px-3 py-2 text-sm font-semibold text-coral-dark">
              {errors.form}
            </p>
          ) : null}

          <button
            type="submit"
            data-testid="auth-submit"
            disabled={submitting}
            className="btn btn-primary w-full disabled:opacity-60"
          >
            {submitting
              ? "Đang xử lý..."
              : mode === "login"
                ? "Đăng nhập"
                : "Tạo tài khoản"}
          </button>
        </form>

        <p className="mt-4 text-center text-xs text-muted">
          {mode === "login" ? (
            <>
              Chưa có tài khoản?{" "}
              <button type="button" onClick={() => switchMode("register")} className="font-bold text-teal-dark hover:underline">
                Đăng ký ngay
              </button>
            </>
          ) : (
            <>
              Đã có tài khoản?{" "}
              <button type="button" onClick={() => switchMode("login")} className="font-bold text-teal-dark hover:underline">
                Đăng nhập
              </button>
            </>
          )}
        </p>

        {mode === "login" ? (
          <p className="mt-5 border-t border-line pt-4 text-[11px] leading-5 text-muted">
            Bằng việc tiếp tục, bạn đồng ý với{" "}
            <Link href="/legal/terms" className="font-semibold text-teal-dark hover:underline">
              Điều khoản
            </Link>{" "}
            và{" "}
            <Link href="/legal/privacy" className="font-semibold text-teal-dark hover:underline">
              Chính sách quyền riêng tư
            </Link>
            .
          </p>
        ) : null}
      </section>
    </div>
  );
}
