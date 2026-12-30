"use client";

import { useRef, useState } from "react";
import { Pencil, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { Button, NativeSelect } from "@rad/ui";
import {
  roleLabels,
  type AdminMember,
  type AdminRole,
  type MemberUpdate,
} from "../lib/admin-data";
import { createSingleFlight } from "../lib/admin-mutation";
import { AdminAsyncRegion } from "./admin-async-region";
import { DialogShell, Field } from "./admin-dialog";
import { EmptyState, StatusBadge } from "./admin-list-chrome";

export function Members({
  members,
  loading,
  loadError,
  refreshing = false,
  refreshError = false,
  onRetry,
  canWrite,
  canManageCredentials,
  onInvite,
  onResend,
  onChange,
  onEdit,
  onRevoke,
}: {
  members: AdminMember[];
  loading: boolean;
  loadError: boolean;
  refreshing?: boolean;
  refreshError?: boolean;
  onRetry: () => void;
  canWrite: boolean;
  canManageCredentials: boolean;
  onInvite: () => void;
  onResend: (id: string) => Promise<void>;
  onChange: (id: string, input: MemberUpdate) => void | Promise<void>;
  onEdit: (member: AdminMember) => void;
  onRevoke: (member: AdminMember) => void;
}) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [rowError, setRowError] = useState("");
  const roleFlight = useRef(createSingleFlight());

  const resend = (id: string) => {
    void roleFlight.current.run(async () => {
      setPendingId(id);
      setRowError("");
      try {
        await onResend(id);
      } catch (error) {
        setRowError(
          error instanceof Error ? error.message : "ارسال دوباره ناموفق بود.",
        );
      } finally {
        setPendingId(null);
      }
    });
  };

  const changeRole = (member: AdminMember, role: AdminRole) => {
    void roleFlight.current.run(async () => {
      setPendingId(member.id);
      setRowError("");
      try {
        await onChange(member.id, { role });
      } catch (error) {
        setRowError(
          error instanceof Error && error.message
            ? error.message
            : "به‌روزرسانی دسترسی ناموفق بود. نقش قبلی سر جایش است.",
        );
      } finally {
        setPendingId(null);
      }
    });
  };

  return (
    <section className="paper-panel data-view">
      <div className="view-heading">
        <div>
          <span className="eyebrow">حریم کارگاه</span>
          <h2>افراد و دسترسی</h2>
          <p>دسترسی هر فرد را بر اساس مسئولیت واقعی او تنظیم کنید.</p>
        </div>
        <Button onClick={onInvite} disabled={!canWrite || loading || loadError}>
          <Plus />
          دعوت فرد جدید
        </Button>
      </div>
      {rowError ? (
        <p className="admin-inline-error" role="alert">
          {rowError}
        </p>
      ) : null}
      <AdminAsyncRegion
        loading={loading}
        loadError={loadError}
        refreshing={refreshing}
        refreshError={refreshError}
        onRetry={onRetry}
        errorMessage="دریافت افراد و دسترسی ناموفق بود. اتصال اینترنت را بررسی و دوباره تلاش کنید."
        loadingLabel="در حال بارگذاری افراد…"
        skeleton="rows"
      >
        {members.length ? (
          <div className="member-list">
            {members.map((member) => (
              <article className="member-row" key={member.id}>
                <div className="member-avatar">{member.name.slice(0, 1)}</div>
                <div>
                  <strong>{member.name}</strong>
                  {member.email && <small>{member.email}</small>}
                  {member.adminPhone ? (
                    <small>
                      شماره ورود: <bdi>{member.adminPhone}</bdi>
                    </small>
                  ) : (
                    <small>شماره ورود تعریف نشده</small>
                  )}
                  {pendingId === member.id ? (
                    <span className="admin-refresh" role="status">
                      در حال ذخیره…
                    </span>
                  ) : null}
                </div>
                <StatusBadge
                  label={member.status === "active" ? "فعال" : "دعوت‌شده"}
                  tone={member.status === "active" ? "green" : "muted"}
                />
                <NativeSelect
                  value={member.role}
                  disabled={
                    !canWrite || member.role === "owner" || pendingId !== null
                  }
                  onChange={(event) =>
                    changeRole(member, event.target.value as AdminRole)
                  }
                  aria-label={`نقش ${member.name}`}
                >
                  {Object.entries(roleLabels)
                    .filter(
                      ([value]) => value !== "owner" || member.role === "owner",
                    )
                    .map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                </NativeSelect>
                <div className="member-actions">
                  {canWrite &&
                    (member.role !== "owner" || canManageCredentials) && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={pendingId !== null}
                        onClick={() => onEdit(member)}
                        aria-label={`ویرایش ${member.name}`}
                      >
                        <Pencil /> ویرایش
                      </Button>
                    )}
                  {canManageCredentials && member.role !== "owner" && (
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={pendingId !== null}
                      onClick={() => onRevoke(member)}
                      aria-label={`حذف دسترسی ${member.name}`}
                    >
                      <Trash2 /> حذف دسترسی
                    </Button>
                  )}
                  {canWrite && member.status === "invited" && (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={pendingId !== null}
                      onClick={() => resend(member.id)}
                    >
                      ارسال دوباره دعوت‌نامه
                    </Button>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            title="هنوز فردی ثبت نشده"
            description="با دعوت، دسترسی کارگاه را برای یک نفر تازه باز کنید."
          />
        )}
      </AdminAsyncRegion>
      <div className="permission-note">
        <ShieldCheck />
        <div>
          <strong>مجوزها روی سرور بررسی می‌شوند</strong>
          <p>
            هر تغییر محصول، سفارش یا عضو از طریق API و نقش ذخیره‌شده در پایگاه
            داده کنترل می‌شود.
          </p>
        </div>
      </div>
    </section>
  );
}

function normalizeMemberPhone(value: string) {
  const latin = value
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
  const digits = latin.replace(/[^\d+]/g, "").replace(/^\+/, "");
  const phone = digits.startsWith("0098")
    ? `0${digits.slice(4)}`
    : digits.startsWith("98")
      ? `0${digits.slice(2)}`
      : digits.length === 10 && digits.startsWith("9")
        ? `0${digits}`
        : digits;
  return /^09\d{9}$/.test(phone) ? phone : null;
}

export function EditMemberDialog({
  member,
  canManageCredentials,
  onClose,
  onSave,
}: {
  member: AdminMember;
  canManageCredentials: boolean;
  onClose: () => void;
  onSave: (id: string, input: MemberUpdate) => Promise<void>;
}) {
  const [name, setName] = useState(member.name);
  const [phone, setPhone] = useState(member.adminPhone ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const flight = useRef(createSingleFlight());
  const canEditPhone = canManageCredentials && member.status === "active";

  return (
    <DialogShell
      title="ویرایش عضو"
      description="شماره ورود ادمین مستقل از شماره حساب فروشگاه است."
      onClose={onClose}
    >
      <form
        className="editor-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) {
            setError("نام را وارد کنید.");
            return;
          }
          const normalized = phone.trim() ? normalizeMemberPhone(phone) : null;
          if (canEditPhone && phone.trim() && !normalized) {
            setError("شماره موبایل معتبر وارد کنید.");
            return;
          }
          if (canEditPhone && !normalized && !member.email) {
            setError("حساب بدون ایمیل باید شماره ورود داشته باشد.");
            return;
          }
          const input: MemberUpdate = { name: name.trim() };
          if (canEditPhone && normalized !== (member.adminPhone ?? null)) {
            input.adminPhone = normalized;
          }
          void flight.current.run(async () => {
            setSaving(true);
            setError("");
            try {
              await onSave(member.id, input);
            } catch (caught) {
              setError(
                caught instanceof Error ? caught.message : "ذخیره ناموفق بود.",
              );
            } finally {
              setSaving(false);
            }
          });
        }}
      >
        <Field label="نام و نام خانوادگی">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        {member.email && (
          <Field label="ایمیل">
            <input dir="ltr" value={member.email} readOnly />
          </Field>
        )}
        <Field
          label="شماره ورود ادمین"
          hint={
            canEditPhone
              ? "برای حذف شماره ورود، فیلد را خالی و تغییرات را ذخیره کنید."
              : "تغییر شماره ورود فقط برای حساب فعال و توسط مالک ممکن است."
          }
        >
          <input
            dir="ltr"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            disabled={!canEditPhone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="۰۹۱۲۳۴۵۶۷۸۹"
          />
        </Field>
        {error && (
          <p className="admin-inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button variant="secondary" type="button" onClick={onClose}>
            انصراف
          </Button>
          <Button type="submit" loading={saving}>
            ذخیره تغییرات
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}

export function InviteDialog({
  onClose,
  onInvite,
}: {
  onClose: () => void;
  onInvite: (member: AdminMember) => void | Promise<void>;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<AdminRole>("viewer");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const inviteFlight = useRef(createSingleFlight());
  return (
    <DialogShell
      title="دعوت فرد جدید"
      description="نقش را متناسب با مسئولیت فرد انتخاب کنید."
      onClose={onClose}
    >
      <form
        className="editor-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (saving) return;
          const emailValue = email.trim().toLowerCase();
          const phoneDigits = normalizeMemberPhone(phone);
          const hasEmail = /^\S+@\S+\.\S+$/.test(emailValue);
          if (
            !name.trim() ||
            (!hasEmail && !phoneDigits) ||
            (emailValue && !hasEmail) ||
            (phone.trim() && !phoneDigits)
          ) {
            setError("نام و ایمیل یا شماره موبایل معتبر را وارد کنید.");
            return;
          }
          setError("");
          void inviteFlight.current.run(async () => {
            setSaving(true);
            try {
              await onInvite({
                id: crypto.randomUUID(),
                name: name.trim(),
                email: hasEmail ? emailValue : "",
                phone: phoneDigits ?? undefined,
                role,
                status: "invited",
              } as AdminMember & { phone?: string });
            } catch (caught) {
              setError(
                caught instanceof Error && caught.message
                  ? caught.message
                  : "دعوت ثبت نشد. نام و ایمیل سر جایشان است.",
              );
            } finally {
              setSaving(false);
            }
          });
        }}
      >
        <Field label="نام و نام خانوادگی">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label="ایمیل (اختیاری اگر موبایل دارید)">
          <input
            dir="ltr"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </Field>
        <Field label="شماره موبایل (برای دعوت پیامکی)">
          <input
            dir="ltr"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="۰۹۱۲۳۴۵۶۷۸۹"
          />
        </Field>
        <Field label="سطح دسترسی">
          <NativeSelect
            value={role}
            onChange={(event) => setRole(event.target.value as AdminRole)}
          >
            {Object.entries(roleLabels)
              .filter(([value]) => value !== "owner")
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </NativeSelect>
        </Field>
        {error && (
          <p className="admin-inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button variant="secondary" type="button" onClick={onClose}>
            انصراف
          </Button>
          <Button type="submit" loading={saving}>
            افزودن دعوت
          </Button>
        </div>
      </form>
    </DialogShell>
  );
}
