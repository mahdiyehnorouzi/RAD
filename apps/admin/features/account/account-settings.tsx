"use client";

import { useState } from "react";
import { Button } from "@rad/ui";
import { Eye, EyeOff } from "lucide-react";
import { Field } from "../../components/admin-dialog";
import { passwordChangeError } from "../../lib/password-change";

export function AccountSettings({
  user,
  onChangePassword,
  onDone,
}: {
  user: { name: string; email: string | null };
  onChangePassword: (input: {
    currentPassword: string;
    newPassword: string;
  }) => Promise<{ ok: boolean }>;
  onDone: (message: string) => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [shown, setShown] = useState({
    current: false,
    next: false,
    confirm: false,
  });
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);

  return (
    <section className="paper-panel data-view account-view">
      <div className="view-heading">
        <div>
          <span className="eyebrow">امنیت حساب</span>
          <h2>حساب کاربری</h2>
          <p>
            {user.name}
            {user.email ? (
              <>
                {" · "}
                <span dir="ltr">{user.email}</span>
              </>
            ) : null}
          </p>
        </div>
      </div>
      <form
        className="editor-form account-form"
        noValidate
        onSubmit={async (event) => {
          event.preventDefault();
          if (saving) return;
          const validation = passwordChangeError({
            currentPassword,
            newPassword,
            confirmPassword,
          });
          if (validation) {
            setSaved("");
            setError(validation);
            return;
          }
          try {
            setSaving(true);
            setError("");
            await onChangePassword({ currentPassword, newPassword });
            setCurrentPassword("");
            setNewPassword("");
            setConfirmPassword("");
            setShown({ current: false, next: false, confirm: false });
            const message =
              "رمز عبور با موفقیت تغییر کرد. در این دستگاه وارد می‌مانید.";
            setSaved(message);
            onDone(message);
          } catch (err) {
            setSaved("");
            setError((err as Error).message);
          } finally {
            setSaving(false);
          }
        }}
      >
        {error && (
          <small className="field-error" role="alert">
            {error}
          </small>
        )}
        {saved && (
          <p className="login-success" role="status">
            {saved}
          </p>
        )}
        <Field label="رمز عبور فعلی">
          <SecretInput
            name="current-password"
            value={currentPassword}
            shown={shown.current}
            disabled={saving}
            autoComplete="current-password"
            onChange={setCurrentPassword}
            onToggle={() =>
              setShown((current) => ({ ...current, current: !current.current }))
            }
          />
        </Field>
        <div className="form-grid">
          <Field label="رمز عبور جدید">
            <SecretInput
              name="new-password"
              value={newPassword}
              shown={shown.next}
              disabled={saving}
              autoComplete="new-password"
              onChange={setNewPassword}
              onToggle={() =>
                setShown((current) => ({ ...current, next: !current.next }))
              }
            />
          </Field>
          <Field label="تکرار رمز عبور جدید">
            <SecretInput
              name="confirm-password"
              value={confirmPassword}
              shown={shown.confirm}
              disabled={saving}
              autoComplete="new-password"
              onChange={setConfirmPassword}
              onToggle={() =>
                setShown((current) => ({
                  ...current,
                  confirm: !current.confirm,
                }))
              }
            />
          </Field>
        </div>
        <p className="account-note">
          نشست‌های باز تا پایان اعتبارشان باقی می‌مانند. ورود بعدی با رمز تازه
          انجام می‌شود.
        </p>
        <div className="dialog-actions account-actions">
          <Button type="submit" loading={saving}>
            ذخیره رمز عبور
          </Button>
        </div>
      </form>
    </section>
  );
}

function SecretInput({
  name,
  value,
  shown,
  disabled,
  autoComplete,
  onChange,
  onToggle,
}: {
  name: string;
  value: string;
  shown: boolean;
  disabled: boolean;
  autoComplete: "current-password" | "new-password";
  onChange: (value: string) => void;
  onToggle: () => void;
}) {
  return (
    <div className="password-field">
      <input
        dir="ltr"
        type={shown ? "text" : "password"}
        name={name}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        minLength={8}
        required
      />
      <Button
        variant="ghost"
        shape="icon"
        size="sm"
        className="password-toggle"
        aria-pressed={shown}
        aria-label={shown ? "پنهان کردن رمز عبور" : "نمایش رمز عبور"}
        onClick={onToggle}
      >
        {shown ? <EyeOff /> : <Eye />}
      </Button>
    </div>
  );
}
