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

function whatsappUrl(message: ReservationMessage): string | null {
  const phone = normalizePhone(message.recipient_phone);
  if (!phone) return null;
  return "https://wa.me/" + phone + "?text=" + encodeURIComponent(message.body);
}

function recipientLabel(message: ReservationMessage): string {
  return (
    (message.recipient_type === "organizer" ? "Organizador" : "Jugador") +
    " @@" +
    message.recipient_name
  );
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  const label =
    (message.recipient_type === "organizer" ? "Organizador" : "Jugador") +
    " · @" +
    message.recipient_name;

  return (
    <article className="message-card">
      <header className="message-card__header">
        <div>
          <h4 className="message-card__title">{label}</h4>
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
  const [sending, setSending] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);

  const messages = data?.messages ?? [];
  const sentCount = messages.filter((message) => sentKeys.has(messageKey(message))).length;
  const reachable = messages.filter((message) => whatsappUrl(message) !== null);

  function toggleSent(key: string) {
    setSentKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function markAllSent() {
    setSentKeys(new Set(messages.map((message) => messageKey(message))));
  }

  async function copyAll() {
    const text = messages
      .map(
        (message) =>
          recipientLabel(message) +
          "\n" +
          (normalizePhone(message.recipient_phone) ?? "sin teléfono") +
          "\n" +
          message.body
      )
      .join("\n\n---\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
    } catch {
      setCopiedAll(false);
    }
  }

  /**
   * Best-effort sequential queue: opens each wa.me link in a new tab with a
   * short gap. Browsers usually allow only the first tab opened from the click
   * gesture, so the UI records whichever tabs actually opened and offers the
   * copy / mark-all fallback when popups are blocked. There is no WhatsApp API.
   */
  async function sendAll() {
    if (reachable.length === 0) return;
    setSending(true);
    setBlocked(false);
    for (const message of reachable) {
      const url = whatsappUrl(message);
      if (!url) continue;
      const opened = window.open(url, "_blank");
      if (opened) {
        opened.opener = null;
        const key = messageKey(message);
        setSentKeys((previous) => new Set(previous).add(key));
      } else {
        setBlocked(true);
      }
      await delay(700);
    }
    setSending(false);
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
            <div className="message-card__actions">
              <button
                type="button"
                className="button button--sm button--primary"
                onClick={sendAll}
                disabled={sending || reachable.length === 0}
              >
                {sending ? "Enviando..." : "Enviar todos"}
              </button>
              <button type="button" className="button button--sm" onClick={copyAll}>
                {copiedAll ? "Copiados ✓" : "Copiar todos"}
              </button>
              <button type="button" className="button button--sm" onClick={markAllSent}>
                Marcar todos como enviados
              </button>
            </div>
          </div>
          <span className="detail-muted">
            {data.messages.length} mensajes · los invitados sin cuenta no reciben mensaje
          </span>
          {blocked ? (
            <div className="callout callout--warn">
              El navegador bloqueó algunas pestañas de WhatsApp. Probá con "Copiar todos" o
              marcá los mensajes como enviados a mano.
            </div>
          ) : null}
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
