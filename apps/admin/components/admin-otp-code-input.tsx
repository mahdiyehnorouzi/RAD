"use client";

import { otpCodeDraft } from "../lib/admin-phone-otp";

const OTP_CODE_LENGTH = 6;

export function AdminOtpCodeInput({
  id,
  value,
  onChange,
  onComplete,
  disabled = false,
  invalid = false,
  labelledBy,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  labelledBy?: string;
}) {
  const activeCell = Math.min(value.length, OTP_CODE_LENGTH - 1);

  return (
    <div className="admin-otp-cells" dir="ltr">
      {Array.from({ length: OTP_CODE_LENGTH }, (_, index) => (
        <span
          key={index}
          className="admin-otp-cell"
          data-active={index === activeCell || undefined}
          aria-hidden="true"
        >
          {value[index]}
        </span>
      ))}
      <input
        id={id}
        name="one-time-code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="done"
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-labelledby={labelledBy}
        onChange={(event) => {
          const next = otpCodeDraft(event.currentTarget.value);
          onChange(next);
          if (next.length === OTP_CODE_LENGTH && next !== value) {
            onComplete?.(next);
          }
        }}
        onFocus={(event) => {
          if (value.length === OTP_CODE_LENGTH) event.currentTarget.select();
        }}
      />
    </div>
  );
}
