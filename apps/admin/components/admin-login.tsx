"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";
import { Button, Checkbox, TextField } from "@rad/ui";
import {
  loadRememberedEmail,
  loadRememberMe,
  saveLoginPreferences,
} from "../lib/admin-storage";
import {
  ADMIN_OTP_RESEND_SECONDS,
  authErrorMessage,
  canonicalIranMobile,
  formatIranMobileDisplay,
  normalizeIranMobileDraft,
  normalizeOtpCode,
  otpCooldownActive,
} from "../lib/admin-phone-otp";
import { AdminOtpCodeInput } from "./admin-otp-code-input";
import { Field } from "./admin-dialog";

function LoginBrand({ tagline }: { tagline?: string }) {
  return (
    <header className="login-visual">
      <div className="brand-block">
        <span className="brand-mark">
          <img src="/rad-logo.png" alt="" width={48} height={48} />
        </span>
        <strong>پنل مدیریت استودیو</strong>
        <small>رَد</small>
      </div>
      {tagline ? <p className="visual-tagline">{tagline}</p> : null}
    </header>
  );
}

function ConnectingScreen() {
  return (
    <div className="connecting-screen" role="status" aria-live="polite">
      <div className="connecting-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <p>در حال اتصال به پنل مدیریت…</p>
    </div>
  );
}

export function AdminLogin({
  onLogin,
  onLoginWithOtp,
  onRequestAdminOtp,
  onForgotPassword,
}: {
  onLogin: (input: {
    email: string;
    password: string;
    rememberMe?: boolean;
  }) => Promise<void>;
  onLoginWithOtp: (input: { phone: string; code: string }) => Promise<void>;
  onRequestAdminOtp: (
    phone: string,
  ) => Promise<{ message: string; expiresInSeconds: number }>;
  onForgotPassword: (email: string) => Promise<{ message: string }>;
}) {
  const [mode, setMode] = useState<"login" | "forgot">("login");
  const [loginMethod, setLoginMethod] = useState<"email" | "phone">("phone");
  const [phone, setPhone] = useState("");
  const [otpStep, setOtpStep] = useState<"phone" | "code">("phone");
  const [sentPhone, setSentPhone] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpBusy, setOtpBusy] = useState(false);
  const verifyLock = useRef(false);
  const [email, setEmail] = useState(() => loadRememberedEmail());
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => loadRememberMe());
  const [error, setError] = useState("");
  const [forgotMessage, setForgotMessage] = useState("");
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    if (otpCooldown <= 0) return undefined;
    const timer = window.setTimeout(
      () => setOtpCooldown((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [otpCooldown]);

  async function sendAdminOtp(rawPhone?: string) {
    const normalized = canonicalIranMobile(rawPhone ?? phone);
    if (!normalized) {
      setError("شماره موبایل را به‌صورت صحیح وارد کنید (مثال: ۰۹۱۲۳۴۵۶۷۸۹).");
      return;
    }
    try {
      setError("");
      setOtpBusy(true);
      await onRequestAdminOtp(normalized);
      setSentPhone(normalized);
      setOtpCode("");
      setOtpStep("code");
      setOtpCooldown(ADMIN_OTP_RESEND_SECONDS);
    } catch (err) {
      if (otpCooldownActive(err)) {
        setSentPhone(normalized);
        setOtpStep("code");
        setOtpCooldown(ADMIN_OTP_RESEND_SECONDS);
        return;
      }
      setError(authErrorMessage(err, "ارسال کد ناموفق بود."));
    } finally {
      setOtpBusy(false);
    }
  }

  async function verifyAdminOtp(codeRaw: string) {
    const code = normalizeOtpCode(codeRaw);
    const normalized = canonicalIranMobile(sentPhone || phone);
    if (!normalized || !code || verifyLock.current) return;
    verifyLock.current = true;
    try {
      setError("");
      setOtpBusy(true);
      setConnecting(true);
      await onLoginWithOtp({ phone: normalized, code });
    } catch (err) {
      setConnecting(false);
      setError(authErrorMessage(err, "کد ورود نامعتبر است."));
    } finally {
      setOtpBusy(false);
      verifyLock.current = false;
    }
  }

  if (connecting) return <ConnectingScreen />;

  if (mode === "forgot") {
    return (
      <div className="login-screen" dir="rtl">
        <LoginBrand />
        <div className="login-form-side">
          <section className="login-form-card">
            <span className="eyebrow">دفتر کوره</span>
            <h1>فراموشی رمز عبور</h1>
            <p>
              ایمیل حساب مدیریتی خود را وارد کنید. یک کد ۶ رقمی به ایمیل شما
              ارسال می‌شود.
            </p>
            <form
              className="editor-form"
              noValidate
              onSubmit={async (event) => {
                event.preventDefault();
                try {
                  setError("");
                  const result = await onForgotPassword(email.trim());
                  setForgotMessage(result.message);
                } catch (err) {
                  setError((err as Error).message);
                }
              }}
            >
              {error && (
                <small className="field-error" role="alert">
                  {error}
                </small>
              )}
              {forgotMessage && (
                <div className="login-success" role="status">
                  <p>{forgotMessage}</p>
                  <a
                    className="text-link"
                    href={`/reset-password?email=${encodeURIComponent(email.trim())}`}
                  >
                    وارد کردن کد بازیابی
                  </a>
                </div>
              )}
              <Field label="ایمیل">
                <input
                  dir="ltr"
                  type="email"
                  name="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="username"
                  required
                />
              </Field>
              <Button type="submit">ارسال کد بازیابی</Button>
              <Button
                variant="link"
                className="text-link-button"
                onClick={() => {
                  setMode("login");
                  setError("");
                  setForgotMessage("");
                }}
              >
                بازگشت به ورود
              </Button>
            </form>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="login-screen" dir="rtl">
      <LoginBrand tagline="هیچ دو رَدی یکسان نیست." />
      <div className="login-form-side">
        <section className="login-form-card">
          <span className="eyebrow">دفتر کوره</span>
          <h1>ورود به مدیریت رَد</h1>
          <p>
            ورود با شماره موبایل تأیید‌شدهٔ حساب مدیریتی. ورود با ایمیل و رمز
            برای مالک و بازیابی همچنان در دسترس است.
          </p>
          <div
            className="login-method-tabs"
            role="tablist"
            aria-label="روش ورود"
          >
            <Button
              type="button"
              variant={loginMethod === "phone" ? "primary" : "ghost"}
              size="sm"
              onClick={() => {
                setLoginMethod("phone");
                setError("");
                setOtpStep("phone");
              }}
            >
              موبایل
            </Button>
            <Button
              type="button"
              variant={loginMethod === "email" ? "primary" : "ghost"}
              size="sm"
              onClick={() => {
                setLoginMethod("email");
                setError("");
              }}
            >
              ایمیل و رمز
            </Button>
          </div>
          {loginMethod === "phone" ? (
            <form
              className="editor-form"
              noValidate
              onSubmit={async (event) => {
                event.preventDefault();
                if (otpStep === "phone") {
                  await sendAdminOtp();
                  return;
                }
                const code = normalizeOtpCode(otpCode);
                if (code) await verifyAdminOtp(code);
              }}
            >
              {error ? (
                <small className="field-error" role="alert">
                  {error}
                </small>
              ) : null}
              {otpStep === "phone" ? (
                <Field label="شماره موبایل">
                  <TextField
                    dir="ltr"
                    inputMode="tel"
                    autoComplete="tel"
                    name="phone"
                    value={phone}
                    onChange={(event) =>
                      setPhone(normalizeIranMobileDraft(event.target.value))
                    }
                    placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                    required
                  />
                </Field>
              ) : (
                <>
                  <p className="visual-tagline">
                    کد به{" "}
                    <bdi dir="ltr">{formatIranMobileDisplay(sentPhone)}</bdi>{" "}
                    پیامک شد.
                  </p>
                  <label id="admin-otp-label" htmlFor="admin-otp-code">
                    کد ۶ رقمی
                  </label>
                  <AdminOtpCodeInput
                    id="admin-otp-code"
                    value={otpCode}
                    invalid={Boolean(error)}
                    disabled={otpBusy}
                    labelledBy="admin-otp-label"
                    onChange={setOtpCode}
                    onComplete={(value) => void verifyAdminOtp(value)}
                  />
                  <div className="login-actions">
                    <Button type="submit" disabled={otpBusy}>
                      تأیید و ورود
                      <ArrowLeft />
                    </Button>
                    <Button
                      type="button"
                      variant="link"
                      className="text-link-button"
                      disabled={otpBusy || otpCooldown > 0}
                      onClick={() => void sendAdminOtp(sentPhone)}
                    >
                      {otpCooldown > 0
                        ? `ارسال دوباره (${otpCooldown})`
                        : "ارسال دوباره کد"}
                    </Button>
                    <Button
                      type="button"
                      variant="link"
                      className="text-link-button"
                      onClick={() => {
                        setOtpStep("phone");
                        setOtpCode("");
                        setError("");
                      }}
                    >
                      تغییر شماره
                    </Button>
                  </div>
                </>
              )}
              {otpStep === "phone" ? (
                <div className="login-actions">
                  <Button type="submit" disabled={otpBusy}>
                    {otpBusy ? "در حال ارسال…" : "ارسال کد تأیید"}
                    <ArrowLeft />
                  </Button>
                </div>
              ) : null}
            </form>
          ) : (
            <form
              className="editor-form"
              noValidate
              onSubmit={async (event) => {
                event.preventDefault();
                try {
                  setError("");
                  saveLoginPreferences(email, rememberMe);
                  setConnecting(true);
                  await onLogin({ email: email.trim(), password, rememberMe });
                } catch (err) {
                  setConnecting(false);
                  setError((err as Error).message);
                }
              }}
            >
              {error ? (
                <small className="field-error" role="alert">
                  {error}
                </small>
              ) : null}
              <Field label="ایمیل">
                <TextField
                  dir="ltr"
                  type="email"
                  name="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="username"
                  required
                />
              </Field>
              <Field label="رمز عبور">
                <div className="password-field">
                  <TextField
                    dir="ltr"
                    type={showPassword ? "text" : "password"}
                    name="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="current-password"
                    minLength={8}
                    required
                  />
                  <Button
                    variant="ghost"
                    shape="icon"
                    size="sm"
                    className="password-toggle"
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={
                      showPassword ? "پنهان کردن رمز عبور" : "نمایش رمز عبور"
                    }
                    aria-pressed={showPassword}
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </Button>
                </div>
              </Field>
              <Checkbox
                className="remember-field"
                name="remember"
                checked={rememberMe}
                onChange={(event) => setRememberMe(event.target.checked)}
                label="مرا به خاطر بسپار — ایمیل و ورود در این مرورگر نگه داشته شود"
              />
              <div className="login-actions">
                <Button type="submit">
                  ورود
                  <ArrowLeft />
                </Button>
                <Button
                  variant="link"
                  className="text-link-button"
                  type="button"
                  onClick={() => {
                    setMode("forgot");
                    setError("");
                  }}
                >
                  رمز عبور را فراموش کرده‌اید؟
                </Button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
