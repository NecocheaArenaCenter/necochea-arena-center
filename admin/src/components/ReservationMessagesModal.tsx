import { useState } from "react";
import { fetchReservationMessages } from "../api";
import { shortDate } from "../format";
import { useApi } from "../useApi";
import type { ReservationMessage, ReservationRow } from "../types";
import { buildWhatsAppUrl, normalizeWhatsAppPhone, openWhatsApp, WHATSAPP_WINDOW_NAME } from "../whatsapp";
import { CopyButton } from "./CopyButton";
import { FetchState } from "./FetchState";
import { Modal } from "./Modal";

/** Stable per-message identity used for the session-only "sent" state. */
function messageKey(message: ReservationMessage): string {
  return (
    message.recipient_type + ":" + (message.recipient_profile_id ?? message.recipient_name)
  );
}

function whatsappUrl(message: ReservationMessage): string | null {
  return buildWhatsAppUrl(message.recipient_phone, message.body);
}

function recipientLabel(message: ReservationMessage): string {
  return (
    (message.recipient_type === "organizer" ? "Organizador" : "Jugador") +
    " @@" +
    message.recipient_name
  );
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
  const phone = normalizeWhatsAppPhone(message.recipient_phone);
  const url = whatsappUrl(message);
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
        {url ? (
          <>
            <a
              className="button button--sm button--primary"
              href={url}
              target={WHATSAPP_WINDOW_NAME}
            >
              Abrir WhatsApp Web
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
  const [queueNext, setQueueNext] = useState(0);
  const [blocked, setBlocked] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);

  const messages = data?.messages ?? [];
  const sentCount = messages.filter((message) => sentKeys.has(messageKey(message))).length;
  const reachable = messages.filter((message) => whatsappUrl(message) !== null);
  const queueDone = reachable.length > 0 && queueNext >= reachable.length;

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
          (normalizeWhatsAppPhone(message.recipient_phone) ?? "sin teléfono") +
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
   * Guided single-tab queue (F33): one click opens exactly one reachable
   * message (organizer / registered players; guests are excluded upstream) in
   * the shared named WhatsApp Web tab and marks it sent. The next click opens
   * the following message in that same tab. No timers fire multiple URLs: the
   * operator sends in WhatsApp between clicks. Unreachable messages are
   * already filtered out of `reachable`. There is no WhatsApp API.
   */
  function openNext() {
    if (queueNext >= reachable.length) return;
    const message = reachable[queueNext];
    const url = whatsappUrl(message);
    if (!url) {
      setQueueNext((value) => value + 1);
      return;
    }
    const opened = openWhatsApp(url);
    if (!opened) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    setSentKeys((previous) => new Set(previous).add(messageKey(message)));
    setQueueNext((value) => value + 1);
  }

  const queueLabel =
    queueNext === 0
      ? "Enviar todos"
      : queueDone
        ? "Todos abiertos ✓"
        : "Abrir siguiente (" + (queueNext + 1) + "/" + reachable.length + ")";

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
                onClick={openNext}
                disabled={reachable.length === 0 || queueDone}
              >
                {queueLabel}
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
              El navegador bloqueó la pestaña de WhatsApp. Permití ventanas emergentes o probá con
              "Copiar todos" / marcá los mensajes como enviados a mano.
            </div>
          ) : null}
          {reachable.length > 0 ? (
            <p className="form-hint">
              Cada clic abre un mensaje en la misma pestaña nombrada <code>nac-whatsapp</code> y lo
              marca como enviado. Enviá el mensaje en WhatsApp antes de pasar al siguiente; no se
              abren pestañas automáticamente.
            </p>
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