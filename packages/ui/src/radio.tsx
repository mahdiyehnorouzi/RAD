import * as React from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import "./radio.css";

export interface RadioProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
> {
  ref?: React.Ref<HTMLInputElement>;
  label?: ReactNode;
  className?: string;
}

export function Radio({
  label,
  className = "",
  ref,
  id,
  ...props
}: RadioProps) {
  const autoId = React.useId();
  const inputId = id ?? autoId;
  return (
    <label
      className={`rad-radio${className ? ` ${className}` : ""}`}
      htmlFor={inputId}
    >
      <input ref={ref} type="radio" id={inputId} {...props} />
      <span className="rad-radio-dot" aria-hidden="true" />
      {label ? <span className="rad-radio-label">{label}</span> : null}
    </label>
  );
}

export interface RadioGroupProps {
  legend?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function RadioGroup({
  legend,
  className = "",
  children,
}: RadioGroupProps) {
  return (
    <fieldset className={`rad-radio-group${className ? ` ${className}` : ""}`}>
      {legend ? (
        <legend className="rad-radio-group-legend">{legend}</legend>
      ) : null}
      {children}
    </fieldset>
  );
}
