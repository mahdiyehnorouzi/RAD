import * as React from "react";
import "./native-select.css";

export interface NativeSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  ref?: React.Ref<HTMLSelectElement>;
}

export function NativeSelect({ className = "", ...props }: NativeSelectProps) {
  return (
    <select {...props} className={`rad-native-select ${className}`.trim()} />
  );
}
