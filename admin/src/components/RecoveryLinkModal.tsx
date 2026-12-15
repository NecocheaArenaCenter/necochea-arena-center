import { useState } from "react";
import { ApiError, createRecoveryLink } from "../api";
import type { Profile, RecoveryLinkResult } from "../types";
import { CopyButton } from "./CopyButton";
import { Modal } from "./Modal";

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Admin-assisted password recovery (F24). The one-time /recuperar token and the
 * olvido template are rendered together so the operator can copy or open the
 * message in WhatsApp Web. No email provider is involved.
 */
export function RecoveryLinkModal({
  profile,
  onClose,
}: {
  profile: Profile;
  onClose: () => void;
}) {
  const [result, setResult] = useState<RecoveryLinkResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setError(null);
    setSubmitting(true);
    try {
      setResult(await createRecoveryLink(profile.id));
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setSubmitting(false);
    }
  }

  const whatsappHref =
    result && result.whatsapp_digits
      ? "https://web.whatsapp.com/send?phone=" +
        result.whatsapp_digits +
        "&text=" +
        encodeURIComponent(result.message)
      : null;

  return (
    <Modal
      title="Enlace de recuperación"
      subtitle={"@" + profile.username + " · " + profile.phone_display}
      onClose={onClose}
      footer={
        <div className="modal__actions">
          {result ? (
            <button type="button" className="button button--primary" onClick={onClose}>
              Cerrar
            </button>
          ) : (
            <>
              <button type="button" className="button" onClick={onClose} disabled={submitting}>
                Cancelar
              </button>
              <button
                type="button"
                className="button button--primary"
                onClick={generate}
                disabled={submitting}
              >
                {submitting ? "Generando..." : "Generar enlace"}
              </button>
            </>
          )}
        </div>
      }
    >
      {error ? <div className="callout callout--error">{error}</div> : null}
      {result ? (
        <div className="recovery-link">
          <div className="callout">
            Enviá este mensaje por WhatsApp. El enlace es de un solo uso y vence en 60 minutos.
          </div>
          <pre className="message-preview">{result.message}</pre>
          <p className="form-hint">
            Enlace directo: <span className="table__nowrap">{result.link}</span>
          </p>
          <div className="message-card__actions">
            {whatsappHref ? (
              <a
                className="button button--sm button--primary"
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                Abrir WhatsApp Web
              </a>
            ) : (
              <span className="form-hint">Sin teléfono válido para WhatsApp.</span>
            )}
            <CopyButton text={result.message} />
          </div>
        </div>
      ) : (
        <p className="panel__note">
          Se genera un token de recuperación nuevo e invalida cualquier enlace anterior sin usar.
          Después podés copiar el mensaje o abrir WhatsApp Web con el teléfono del usuario.
        </p>
      )}
    </Modal>
  );
}
