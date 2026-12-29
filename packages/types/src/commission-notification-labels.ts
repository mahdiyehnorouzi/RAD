/** Persian presentation for commission SMS / notification admin UI (RAD-237). */

const EVENT_LABELS: Record<string, string> = {
  "commission.registered": "ثبت سفارش اختصاصی",
  "commission.assigned": "تخصیص هنرمند",
  "commission.message": "پیام جدید",
  "commission.quote": "پیشنهاد قیمت",
  "commission.receipt.review": "بررسی رسید",
  "commission.receipt.rejected": "رد رسید",
  "commission.deposit.verified": "تأیید پیش‌پرداخت",
  "commission.action.required": "اقدام لازم",
  "commission.delay": "تأخیر ساخت",
  "commission.settlement.requested": "درخواست تسویه",
  "commission.settlement.verified": "تسویه تأیید شد",
  "commission.dispatched": "ارسال شد",
  "commission.handoff": "تحویل در استودیو",
  "commission.refund.completed": "بازپرداخت انجام شد",
  "commission.completed": "تکمیل سفارش",
};

const ROLE_LABELS: Record<string, string> = {
  customer: "مشتری",
  artist: "هنرمند",
  manager: "مدیر",
  finance: "مسئول مالی",
};

const STATUS_LABELS: Record<string, string> = {
  pending: "در انتظار ارسال",
  processing: "در حال پردازش",
  submitted: "ارسال به سامانه پیامک",
  delivered: "تحویل داده شده",
  retry_scheduled: "در انتظار تلاش مجدد",
  failed: "ارسال ناموفق",
  suppressed: "ارسال نشده طبق سیاست",
  reconciliation_required: "نیازمند بررسی",
};

const MODE_LABELS: Record<string, string> = {
  off: "غیرفعال",
  test: "آزمایشی",
  live: "فعال",
};

export function commissionNotificationEventLabel(value: string) {
  return EVENT_LABELS[value] ?? value;
}

export function commissionNotificationRoleLabel(value: string) {
  return ROLE_LABELS[value] ?? value;
}

export function commissionNotificationStatusLabel(value: string) {
  return STATUS_LABELS[value] ?? value;
}

export function commissionSmsModeLabel(value: string) {
  return MODE_LABELS[value] ?? value;
}

export const COMMISSION_NOTIFICATION_STATUS_OPTIONS = [
  "",
  "pending",
  "processing",
  "submitted",
  "delivered",
  "retry_scheduled",
  "failed",
  "suppressed",
  "reconciliation_required",
] as const;
