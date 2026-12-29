import * as React from "react";
import type { InputHTMLAttributes } from "react";
import "./checkbox.css";

export interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
> {
  ref?: React.Ref<HTMLInputElement>;
  label?: React.ReactNode;
  className?: string;
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3.5 8.2 6.4 11l6.1-6.8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Checkbox({
  label,
  className = "",
  ref,
  id,
  ...props
}: CheckboxProps) {
  const autoId = React.useId();
  const inputId = id ?? autoId;
  return (
    <label
      className={`rad-checkbox${className ? ` ${className}` : ""}`}
      htmlFor={inputId}
    >
      <input ref={ref} type="checkbox" id={inputId} {...props} />
      <span className="rad-checkbox-box" aria-hidden="true">
        <CheckIcon />
      </span>
      {label ? <span className="rad-checkbox-label">{label}</span> : null}
    </label>
  );
}
