"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type MouseEvent,
} from "react";

export type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

function EyeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M3 3l18 18" />
      <path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.8 17.8 0 0 1-3.2 4.2" />
      <path d="M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 4.4-1" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
    </svg>
  );
}

/**
 * Password input with a visibility toggle. The input element is never
 * remounted: only its `type` attribute changes, so value and form state stay
 * intact. The caret/selection is captured before toggling and restored after.
 */
export function PasswordInput({
  id,
  className,
  autoCapitalize = "none",
  autoCorrect = "off",
  spellCheck = false,
  ...props
}: PasswordInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [visible, setVisible] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectionRef = useRef<{ start: number | null; end: number | null } | null>(null);

  useEffect(() => {
    const selection = selectionRef.current;
    const input = inputRef.current;
    if (!selection || !input) return;
    selectionRef.current = null;
    try {
      if (selection.start !== null && selection.end !== null) {
        input.setSelectionRange(selection.start, selection.end);
      }
    } catch {
      // Ignore inputs whose type does not support selection ranges.
    }
  }, [visible]);

  function toggleVisibility(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    const input = inputRef.current;
    if (input) {
      selectionRef.current = { start: input.selectionStart, end: input.selectionEnd };
    }
    setVisible((current) => !current);
  }

  const toggleLabel = visible ? "Ocultar contraseña" : "Mostrar contraseña";

  return (
    <span className="password-input">
      <input
        {...props}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        spellCheck={spellCheck}
        ref={inputRef}
        id={inputId}
        type={visible ? "text" : "password"}
        className={className ? `password-input__field ${className}` : "password-input__field"}
      />
      <button
        type="button"
        className="password-input__toggle"
        aria-label={toggleLabel}
        aria-pressed={visible}
        aria-controls={inputId}
        title={toggleLabel}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggleVisibility}
      >
        {visible ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </span>
  );
}

export default PasswordInput;
