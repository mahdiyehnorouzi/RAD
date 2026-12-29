import * as React from "react";
import "./text-area.css";

export interface TextAreaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref?: React.Ref<HTMLTextAreaElement>;
}

export function TextArea({ className = "", ...props }: TextAreaProps) {
  return (
    <textarea {...props} className={`rad-text-area ${className}`.trim()} />
  );
}
