import * as React from "react";
import type { InputHTMLAttributes } from "react";
import "./text-field.css";

export interface TextFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "size"
> {
  ref?: React.Ref<HTMLInputElement>;
  className?: string;
}

export function TextField({ className = "", ref, ...props }: TextFieldProps) {
  return (
    <input
      ref={ref}
      className={`rad-text-field${className ? ` ${className}` : ""}`}
      {...props}
    />
  );
}
