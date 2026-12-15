import { useState } from "react";
import { ApiError, fetchPendingWelcomes, sendWelcome } from "../api";
import { downloadContact, normalizeContactPhone } from "../contact";
import { shortDate } from "../format";
import type { WelcomePendingRow, WelcomeSendResult } from "../types";
import { useApi } from "../useApi";
import { buildWhatsAppUrl, openWhatsApp, preopenWhatsAppTab, WHATSAPP_WINDOW_NAME } from "../whatsapp";
import { CopyButton } from "./CopyButton";
import { EmptyState } from "./EmptyState";
import { FetchState } from "./FetchState";
import { Modal } from "./Modal";

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Assisted welcome: real signups that still have `phone_verified_at` NULL. The
 * admin generates a single-use link on the server and opens WhatsApp so the
 * conversation starts with the message ready. Resending rotates the token.
 * Individual sends reuse the shared named WhatsApp Web tab (F33).
 */
export function WelcomePendingModal({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [reloadKey, setReloadKey] = useState(0);
  const { data, loading, error } = useApi(fetchPendingWelcomes, [reloadKey]);
  const [sent, setSent] = useState<Record<string, WelcomeSendResult>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);

  const rows = data ?? [];

  async function handleSend(row: WelcomePendingRow) {
    // Pre-open the named tab synchronously so Firefox keeps the user gesture;
    // the URL is replaced once the server returns the digits and the message.
    const popup = preopenWhatsAppTab();
    setBusy(row.profile_id);
    setSendError(null);
    try {
      const result = await sendWelcome(row.profile_id);
      const waUrl = buildWhatsAppUrl(result.whatsapp_digits, result.message);
      if (waUrl) {
        if (popup) {
          // Detach the opener before navigating to the third-party WhatsApp page.
          popup.opener = null;
          popup.location.replace(waUrl);
        } else {
          openWhatsApp(waUrl);
        }
      } else {
        popup?.close();
      }
      setSent((previous) => ({ ...previous, [row.profile_id]: result }));
      setReloadKey((value) => value + 1);
      onChanged?.();
    } catch (caught) {
      popup?.close();
      setSendError(describeError(caught));
    } finally {
      setBusy(null);
    }
  }

  async function copyPhone(row: WelcomePendingRow) {
    const phone = normalizeContactPhone(row.phone);
    if (!phone) return;
    try {
      await navigator.clipboard.writeText("+" + phone);
      setCopiedPhone(row.profile_id);
      window.setTimeout(() => {
        setCopiedPhone((current) => (current === row.profile_id ? null : current));
      }, 2000);
    } catch {
      setCopiedPhone(null);
    }
  }

  return (
    <Modal
      title="Bienvenidas pendientes"
      subtitle="Cuentas con teléfono sin validar · el link activa la cuenta y entra al home"
      onClose={onClose}
      footer={
        <div className="modal__actions">
          <span className="detail-muted">{rows.length} pendientes</span>
          <button type="button" className="button" onClick={onClose}>
            Cerrar
          </button>
        </div>
      }
    >
      <FetchState loading={loading} error={error} />
      {sendError ? <div className="callout callout--error">{sendError}</div> : null}
      {!loading && !error ? (
        rows.length === 0 ? (
          <EmptyState title="No hay cuentas pendientes" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Usuario</th>
                  <th>Teléfono</th>
                  <th>Alta</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const result = sent[row.profile_id];
                  const working = busy === row.profile_id;
                  const phone = normalizeContactPhone(row.phone);
                  const waUrl = result
                    ? buildWhatsAppUrl(result.whatsapp_digits, result.message)
                    : null;
                  return (
                    <tr key={row.profile_id}>
                      <td>
                        <span className="table__primary">@{row.username}</span>
                        <span className="table__secondary">{row.full_name}</span>
                      </td>
                      <td className="table__nowrap">
                        <span className="welcome-phone">{row.phone_display}</span>
                        {phone ? (
                          <div className="welcome-actions">
                            <button
                              type="button"
                              className="button button--sm"
                              title="Descargar contacto (.vcf)"
                              onClick={() =>
                                downloadContact({
                                  fullName: row.full_name,
                                  username: row.username,
                                  phone: row.phone,
                                })
                              }
                            >
                              Descargar contacto
                            </button>
                            <button
                              type="button"
                              className="button button--sm"
                              onClick={() => copyPhone(row)}
                            >
                              {copiedPhone === row.profile_id ? "Copiado ✓" : "Copiar número"}
                            </button>
                          </div>
                        ) : null}
                      </td>
                      <td className="table__nowrap">
                        {shortDate(row.created_at.slice(0, 10))}
                      </td>
                      <td>
                        {result ? (
                          <div className="welcome-actions">
                            <span className="chip chip--accent">Enviado ✓</span>
                            {waUrl ? (
                              <a
                                className="button button--sm"
                                href={waUrl}
                                target={WHATSAPP_WINDOW_NAME}
                              >
                                Abrir WhatsApp Web
                              </a>
                            ) : null}
                            <CopyButton text={result.message} />
                            <button
                              type="button"
                              className="button button--sm"
                              disabled={working}
                              onClick={() => handleSend(row)}
                            >
                              {working ? "Reenviando..." : "Reenviar"}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="button button--sm button--primary"
                            disabled={working}
                            onClick={() => handleSend(row)}
                          >
                            {working ? "Enviando..." : "Enviar bienvenida"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : null}
      <p className="form-hint">
        El link es de un solo uso y vence en 7 días. Reenviar genera un link nuevo y anula el
        anterior. Los botones de WhatsApp reutilizan la pestaña nombrada <code>nac-whatsapp</code>;
        una pestaña abierta a mano no se adopta. WhatsApp no crea contactos desde un link: descargá
        el .vcf e importalo en la agenda del teléfono para que WhatsApp Web/Desktop muestre el
        nombre.
      </p>
    </Modal>
  );
}