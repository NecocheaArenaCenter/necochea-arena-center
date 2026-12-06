import { useState } from "react";
import { ApiError, resetUserPassword } from "../api";
import type { Profile, ResetPasswordResult } from "../types";
import { Modal } from "./Modal";

export function ResetPasswordModal({
  profile,
  onClose,
  onDone,
}: {
  profile: Profile;
  onClose: () => void;
  onDone: () => void;
}) {
  const [result, setResult] = useState<ResetPasswordResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function generate() {
    setError(null);
    setSubmitting(true);
    try {
      setResult(await resetUserPassword(profile.id));
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
      } else {
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.temporary_password);
      setCopied(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  if (!result) {
    return (
      <Modal
        title="Resetear contraseña"
        subtitle={"@" + profile.username}
        onClose={onClose}
        footer={
          <div className="modal__actions">
            <button type="button" className="button" onClick={onClose} disabled={submitting}>
              Cancelar
            </button>
            <button
              type="button"
              className="button button--primary"
              onClick={generate}
              disabled={submitting}
            >
              {submitting ? "Generando..." : "Generar contraseña temporal"}
            </button>
          </div>
        }
      >
        <div className="callout callout--warn">
          La contraseña actual dejará de funcionar. El usuario deberá elegir una nueva al iniciar
          sesión.
        </div>
        {error ? <div className="callout callout--error">{error}</div> : null}
      </Modal>
    );
  }

  return (
    <Modal
      title="Resetear contraseña"
      subtitle={"@" + profile.username}
      onClose={onDone}
      footer={
        <div className="modal__actions">
          <button type="button" className="button button--primary" onClick={onDone}>
            Cerrar
          </button>
        </div>
      }
    >
      <div className="temp-password">
        <div className="callout callout--error">
          Mostrala ahora: no se vuelve a mostrar.
        </div>
        <div className="temp-password__code" aria-label="Contraseña temporal">
          {result.temporary_password}
        </div>
        <div className="temp-password__row">
          <button
            type="button"
            className="button button--sm"
            onClick={copy}
            aria-label="Copiar contraseña temporal"
          >
            Copiar
          </button>
          <span className="form-hint" aria-live="polite">
            {copied ? "Copiada" : ""}
          </span>
        </div>
        {error ? <div className="callout callout--error">{error}</div> : null}
        <p className="form-hint">
          El usuario deberá cambiar esta contraseña en su próximo inicio de sesión.
        </p>
      </div>
    </Modal>
  );
}
