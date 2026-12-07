import { useState } from "react";
import { fetchReservationMessages } from "../api";
import { shortDate } from "../format";
import { useApi } from "../useApi";
import type { ReservationMessage, ReservationRow } from "../types";
import { CopyButton } from "./CopyButton";
import { FetchState } from "./FetchState";
import { Modal } from "./Modal";

/** Stable per-message identity used for the session-only "sent" state. */
function messageKey(message: ReservationMessage): string {
  return (
    message.recipient_type + ":" + (message.recipient_profile_id ?? message.recipient_name)
  );
}

/**
 * Fail closed: the server already sends a validated 13-digit AR mobile or null.
 * Only accept 11-15 digits after stripping so a raw phone can never produce a
 * bogus wa.me / WhatsApp Web link.
 */
function normalizePhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, "");
  return /^\d{11,15}$/.test(digits) ? digits : null;
}

function MessageCard({
  message,
  sent,
  onToggleSent,
}: {
  message: ReservationMessage;
  sent: boolean;
  onToggleSent: () => void;
}) {
  const phone = normalizePhone(message.recipient_phone);
  const encodedBody = encodeURIComponent(message.body);
  const recipientLabel =
    (message.recipient_type === "organizer" ? "Organizador" : "Jugador") +
    " · @" +
    message.recipient_name;

  return (
    <article className="message-card">
      <header className="message-card__header">
        <div>
          <h4 className="message-card__title">{recipientLabel}</h4>
          <span className="message-card__phone">
            {phone ? "+" + phone : "Sin teléfono válido"}
          </span>
        </div>
        <span className="chip chip--accent">Copiar / WhatsApp</span>
      </header>
      <pre className="message-preview">{message.body}</pre>
      <div className="message-card__actions">
        {phone ? (
          <>
            <a
              className="button button--sm button--primary"
              href={"https://wa.me/" + phone + "?text=" + encodedBody}
              target="_blank"
              rel="noopener noreferrer"
            >
              Abrir WhatsApp
            </a>
            <a
              className="button button--sm"
              href={"https://web.whatsapp.com/send?phone=" + phone + "&text=" + encodedBody}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp Web
            </a>
          </>
        ) : (
          <button type="button" className="button button--sm" disabled>
            WhatsApp no disponible
          </button>
        )}
        <CopyButton text={message.body} />
        <button
          type="button"
          className={"button button--sm" + (sent ? " message-card__sent" : "")}
          aria-pressed={sent}
          onClick={onToggleSent}
        >
          Enviado ✓
        </button>
      </div>
    </article>
  );
}

export function ReservationMessagesModal({
  row,
  onClose,
}: {
  row: ReservationRow;
  onClose: () => void;
}) {
  const { data, loading, error } = useApi(
    () => fetchReservationMessages(row.id),
    [row.id]
  );
  const [sentKeys, setSentKeys] = useState<Set<string>>(() => new Set());

  const messages = data?.messages ?? [];
  const sentCount = messages.filter((message) => sentKeys.has(messageKey(message))).length;

  function toggleSent(key: string) {
    setSentKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const subtitle =
    shortDate(row.date) +
    " · " +
    row.start_time +
    " - " +
    row.end_time +
    " · @" +
    row.organizer;

  return (
    <Modal
      title="Mensajes de la reserva"
      subtitle={subtitle}
      onClose={onClose}
      footer={
        <div className="modal__actions">
          <span className="messages-progress" aria-live="polite">
            {sentCount}/{messages.length} enviados
          </span>
          <button type="button" className="button" onClick={onClose}>
            Cerrar
          </button>
        </div>
      }
    >
      <FetchState loading={loading} error={error} />
      {!loading && !error && data ? (
        <div className="reservation-messages reservation-messages--modal">
          <div className="reservation-messages__header">
            <span className="roster-panel__title">Mensajes para enviar</span>
            <span className="detail-muted">
              {data.messages.length} mensajes · los invitados sin cuenta no reciben mensaje
            </span>
          </div>
          {data.guest_names.length > 0 ? (
            <p className="form-hint">
              Invitados incluidos en el texto pero sin mensaje propio:{" "}
              {data.guest_names.join(", ")}.
            </p>
          ) : null}
          <div className="message-cards">
            {data.messages.map((message) => {
              const key = messageKey(message);
              return (
                <MessageCard
                  key={key}
                  message={message}
                  sent={sentKeys.has(key)}
                  onToggleSent={() => toggleSent(key)}
                />
              );
            })}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
