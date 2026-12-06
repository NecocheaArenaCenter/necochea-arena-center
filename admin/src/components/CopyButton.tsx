import { useState } from "react";
import { ApiError } from "../api";

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

export function CopyButton({ text, label = "Copiar" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function copy() {
    setError(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (caught) {
      setError(describeError(caught));
    }
  }

  return (
    <div className="copy-row">
      <button type="button" className="button button--sm" onClick={copy}>
        {label}
      </button>
      <span className="copy-toast" aria-live="polite">
        {copied ? "Copiado" : ""}
      </span>
      {error ? <span className="field-error">{error}</span> : null}
    </div>
  );
}