import * as React from "react";
import "./file-input.css";

export interface FileInputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "type"
> {
  ref?: React.Ref<HTMLInputElement>;
  label: string;
  hint?: string;
  files?: File[];
  onClearFile?: (index: number) => void;
  error?: string;
}

export function FileInput({
  label,
  hint,
  files = [],
  onClearFile,
  error,
  className = "",
  id,
  disabled,
  ...props
}: FileInputProps) {
  const autoId = React.useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;

  return (
    <div className={`rad-file-input ${className}`.trim()}>
      <label htmlFor={inputId} className="rad-file-input-label">
        {label}
      </label>
      {hint ? (
        <p id={hintId} className="rad-file-input-hint">
          {hint}
        </p>
      ) : null}
      {files.length ? (
        <ul className="rad-file-input-list" aria-live="polite">
          {files.map((file, index) => (
            <li key={`${file.name}-${file.size}-${index}`}>
              <span className="rad-file-input-name">{file.name}</span>
              {onClearFile ? (
                <button
                  type="button"
                  className="rad-file-input-remove"
                  disabled={disabled}
                  onClick={() => onClearFile(index)}
                >
                  ×
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="rad-file-input-control">
        <input
          {...props}
          id={inputId}
          type="file"
          disabled={disabled}
          className="rad-file-input-native"
          aria-describedby={
            [hintId, errorId].filter(Boolean).join(" ") || undefined
          }
          aria-invalid={error ? true : undefined}
        />
        <span className="rad-file-input-trigger" aria-hidden="true">
          {label}
        </span>
      </div>
      {error ? (
        <p id={errorId} className="rad-file-input-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
