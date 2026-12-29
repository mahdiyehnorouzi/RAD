import { api } from "./api";

export const ADMIN_OTP_RESEND_SECONDS = 60;

const OTP_LENGTH = 6;

function toLatinDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}

export function normalizeIranMobileDraft(raw: string) {
  const digits = toLatinDigits(raw).replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("98") && digits.length >= 12)
    return `0${digits.slice(2, 12)}`;
  if (digits.startsWith("9") && digits.length === 10) return `0${digits}`;
  return digits.slice(0, 11);
}

export function canonicalIranMobile(raw: string) {
  const digits = toLatinDigits(raw).replace(/\D/g, "");
  const normalized =
    digits.startsWith("98") && digits.length === 12
      ? `0${digits.slice(2)}`
      : digits.startsWith("9") && digits.length === 10
        ? `0${digits}`
        : digits;
  return /^09\d{9}$/.test(normalized) ? normalized : null;
}

export function otpCodeDraft(raw: string) {
  return toLatinDigits(raw).replace(/\D/g, "").slice(0, OTP_LENGTH);
}

export function normalizeOtpCode(raw: string) {
  const digits = toLatinDigits(raw).replace(/\D/g, "");
  return digits.length === OTP_LENGTH ? digits : null;
}

function authErrorMessage(error: unknown, fallback: string) {
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return fallback;
}

export function otpCooldownActive(error: unknown) {
  return (
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: string }).code === "otp_cooldown"
  );
}

export function formatIranMobileDisplay(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length !== 11) return phone;
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
}

export async function requestAdminOtp(phone: string) {
  return api<{ message: string; expiresInSeconds: number }>(
    "/auth/admin/otp/request",
    { method: "POST", body: JSON.stringify({ phone }) },
  );
}

export async function signInAdminWithOtp(phone: string, code: string) {
  return api<{ user: { adminRole?: string | null } }>(
    "/auth/admin/otp/signin",
    {
      method: "POST",
      body: JSON.stringify({ phone, code }),
    },
  );
}

export { authErrorMessage };
