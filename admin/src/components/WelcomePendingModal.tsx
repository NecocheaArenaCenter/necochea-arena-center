import { useState } from "react";
import { ApiError, fetchPendingWelcomes, sendWelcome } from "../api";
import { shortDate } from "../format";
import type { WelcomePendingRow, WelcomeSendResult } from "../types";
import { useApi } from "../useApi";
import { CopyButton } from "./CopyButton";
import { EmptyState } from "./EmptyState";
import { FetchState } from "./FetchState";
import { Modal } from "./Modal";

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

function whatsappUrl(result: WelcomeSendResult): string {
  return (
    "https://web.whatsapp.com/send?phone=" +
    result.whatsapp_digits +
    "&text=" +
    encodeURIComponent(result.message)
  );
}

/**
 * Assisted welcome: real signups that still have `phone_verified_at` NULL. The
 * admin generates a single-use link on the server and opens WhatsApp so the
 * conversation starts with the message ready. Resending rotates the token.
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

  const rows = data ?? [];

  async function handleSend(row: WelcomePendingRow) {
    // Open the tab synchronously so the browser keeps the user gesture; the URL
    // is replaced once the server returns the digits and the message.
    const popup = window.open("about:blank", "_blank");
    setBusy(row.profile_id);
    setSendError(null);
    try {
      const result = await sendWelcome(row.profile_id);
      const waUrl = whatsappUrl(result);
      if (popup) {
        // Detach the opener before navigating to the third-party WhatsApp page.
        popup.opener = null;
        popup.location.replace(waUrl);
      } else {
        window.open(waUrl, "_blank");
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
                  return (
                    <tr key={row.profile_id}>
                      <td>
                        <span className="table__primary">@{row.username}</span>
                        <span className="table__secondary">{row.full_name}</span>
                      </td>
                      <td className="table__nowrap">{row.phone_display}</td>
                      <td className="table__nowrap">
                        {shortDate(row.created_at.slice(0, 10))}
                      </td>
                      <td>
                        {result ? (
                          <div className="welcome-actions">
                            <span className="chip chip--accent">Enviado ✓</span>
                            <a
                              className="button button--sm"
                              href={whatsappUrl(result)}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Abrir WhatsApp Web
                            </a>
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
        anterior.
      </p>
    </Modal>
  );
}
