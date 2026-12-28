import { Fragment, useEffect, useState } from "react";
import {
  ApiError,
  addReservationPlayer,
  approveReservationPayment,
  cancelReservation,
  completeReservation,
  fetchProfiles,
  fetchReservations,
  fetchReservationsRange,
} from "../api";
import { EmptyState } from "../components/EmptyState";
import { FetchState } from "../components/FetchState";
import { Modal } from "../components/Modal";
import { Panel } from "../components/Panel";
import { ReservationForm } from "../components/ReservationForm";
import { ReservationMessagesModal } from "../components/ReservationMessagesModal";
import { PaymentBadge, StatusBadge } from "../components/StatusBadge";
import { money, shortDate, todayISO } from "../format";
import {
  FUTURE_TO,
  HISTORY_FROM,
  addDaysISO,
  bucketReservations,
} from "../reservation-groups";
import { useApi } from "../useApi";
import { useDataVersion } from "../useDataVersion";
import { UserAutocomplete } from "../components/UserAutocomplete";
import type { AddPlayerPayload, ReservationRow } from "../types";

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Efectivo",
  transfer: "Transferencia",
  mercadopago: "MercadoPago",
};

function paymentMethodLabel(method: string | null): string {
  if (!method) return "sin método";
  return PAYMENT_METHOD_LABELS[method] ?? method;
}

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

function ReservationDetail({ row }: { row: ReservationRow }) {
  return (
    <Fragment>
      <dl className="detail-grid">
        <div className="detail-cell">
          <dt>Fecha</dt>
          <dd>{shortDate(row.date)}</dd>
        </div>
        <div className="detail-cell">
          <dt>Horario</dt>
          <dd>
            {row.start_time} - {row.end_time} ({row.duration_hours} h)
          </dd>
        </div>
        {row.end_date && row.end_date !== row.date ? (
          <div className="detail-cell">
            <dt>Fin</dt>
            <dd>
              {shortDate(row.end_date)} {row.end_time} <span className="chip chip--warn">cruza medianoche</span>
            </dd>
          </div>
        ) : null}
        <div className="detail-cell">
          <dt>Organizador</dt>
          <dd>
            &#64;{row.organizer} · {row.organizer_name}
          </dd>
        </div>
        <div className="detail-cell">
          <dt>Jugadores</dt>
          <dd>{row.players.length > 0 ? row.players.join(", ") : "Sin jugadores"}</dd>
        </div>
        <div className="detail-cell">
          <dt>PCs</dt>
          <dd>{row.boxes.length > 0 ? row.boxes.join(", ") : "-"}</dd>
        </div>
        {row.games && row.games.length > 0 ? (
          <div className="detail-cell detail-cell--wide">
            <dt>Juegos</dt>
            <dd>
              <span className="chips">
                {row.games.map((game, index) => (
                  <span
                    key={game.id}
                    className={
                      "chip" +
                      (index === 0 ? " chip--accent" : "") +
                      (game.is_active === 0 ? " chip--muted" : "")
                    }
                  >
                    {game.title}
                    {index === 0 ? " · Primario" : ""}
                    {game.is_active === 0 ? " · archivado" : ""}
                  </span>
                ))}
              </span>
            </dd>
          </div>
        ) : null}
        <div className="detail-cell">
          <dt>Estado</dt>
          <dd>
            <StatusBadge status={row.status} />
          </dd>
        </div>
        <div className="detail-cell">
          <dt>Estado del pago</dt>
          <dd>
            <PaymentBadge status={row.payment_status} />{" "}
            <span className="detail-muted">{paymentMethodLabel(row.payment_method)}</span>
          </dd>
        </div>
        <div className="detail-cell">
          <dt>Total</dt>
          <dd className="detail-amount">{money(row.total_price_ars)}</dd>
        </div>
        {row.confirmed_at ? (
          <div className="detail-cell detail-cell--wide">
            <dt>Confirmación</dt>
            <dd>
              {row.confirmation_source ?? "manual"} · {row.confirmed_by ?? "-"} ·{" "}
              {row.confirmed_at}
            </dd>
          </div>
        ) : null}
        {row.proof_reference ? (
          <div className="detail-cell detail-cell--wide">
            <dt>Comprobante</dt>
            <dd>{row.proof_reference}</dd>
          </div>
        ) : null}
        {row.notes ? (
          <div className="detail-cell detail-cell--wide">
            <dt>Notas</dt>
            <dd>{row.notes}</dd>
          </div>
        ) : null}
      </dl>
      {row.allocation && !row.allocation.contiguous ? (
        <div className="callout callout--warn">
          {row.allocation.warning ?? "Algunos jugadores no estarán en PCs contiguas."}
        </div>
      ) : null}
      <p className="panel__note">
        Las acciones de pago y cierre escriben en la SQLite local compartida con el sitio.
      </p>
    </Fragment>
  );
}

function ReservationRoster({
  row,
  onAddPlayer,
}: {
  row: ReservationRow;
  onAddPlayer: (position: number) => void;
}) {
  return (
    <div className="roster-panel">
      <span className="roster-panel__title">Roster por PC</span>
      <ul className="roster-list">
        {row.boxes.map((boxId, position) => {
          const slot = row.roster.find((entry) => entry.position === position);
          return (
            <li className="roster-item" key={boxId}>
              <span className="roster-item__box">{boxId}</span>
              <span className="roster-item__name">
                {slot ? slot.name : "Vacio"}
                {slot && slot.guest_name ? (
                  <span className="roster-item__tag">invitado</span>
                ) : null}
              </span>
              {slot ? null : (
                <button
                  type="button"
                  className="button button--sm"
                  onClick={() => onAddPlayer(position)}
                >
                  Agregar jugador
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <span className="roster-panel__title">Eventos</span>
      {row.events.length === 0 ? (
        <span className="detail-muted">Sin eventos registrados.</span>
      ) : (
        <ul className="event-list">
          {row.events.map((event) => (
            <li className="event-item" key={event.id}>
              <span className="event-item__type">{event.type}</span>
              <span className="event-item__message">{event.message ?? "-"}</span>
              <span className="event-item__time">{event.created_at}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AddPlayerForm({
  reservationId,
  position,
  onCancel,
  onAdded,
}: {
  reservationId: string;
  position: number;
  onCancel: () => void;
  onAdded: (row: ReservationRow) => void;
}) {
  const profilesState = useApi(fetchProfiles, []);
  const profiles = profilesState.data ?? [];
  const [kind, setKind] = useState<"registered" | "guest">("registered");
  const [username, setUsername] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    let payload: AddPlayerPayload;
    if (kind === "registered") {
      if (!username.trim()) {
        setError("Elegi un jugador registrado.");
        return;
      }
      payload = { position, kind: "registered", username: username.trim() };
    } else {
      if (!guestName.trim()) {
        setError("Completa el nombre del invitado.");
        return;
      }
      payload = {
        position,
        kind: "guest",
        guest_name: guestName.trim(),
        ...(guestPhone.trim() ? { guest_phone: guestPhone.trim() } : {}),
      };
    }
    setBusy(true);
    try {
      onAdded(await addReservationPlayer(reservationId, payload));
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="add-player" onSubmit={submit}>
      <div className="add-player__header">
        <strong>Agregar jugador al puesto {position + 1}</strong>
        <div className="team-toggle" role="group" aria-label="Tipo de jugador">
          <button
            type="button"
            className={"team-toggle__btn" + (kind === "registered" ? " is-active" : "")}
            aria-pressed={kind === "registered"}
            onClick={() => setKind("registered")}
          >
            Registrado
          </button>
          <button
            type="button"
            className={"team-toggle__btn" + (kind === "guest" ? " is-active" : "")}
            aria-pressed={kind === "guest"}
            onClick={() => setKind("guest")}
          >
            Invitado
          </button>
        </div>
      </div>
      {error ? <div className="callout callout--error">{error}</div> : null}
      {profilesState.error ? (
        <div className="callout callout--error">
          No se pudieron cargar los perfiles: {profilesState.error}
        </div>
      ) : null}
      {kind === "registered" ? (
        <UserAutocomplete
          id={"add-player-" + position}
          label="Jugador registrado"
          value={username}
          profiles={profiles}
          placeholder="Buscar jugador..."
          onChange={setUsername}
        />
      ) : (
        <div className="form-grid">
          <label className="form-field">
            <span className="form-field__label">Nombre del invitado</span>
            <input
              value={guestName}
              maxLength={80}
              placeholder="Ej. Pedro (sin cuenta)"
              onChange={(event) => setGuestName(event.target.value)}
            />
          </label>
          <label className="form-field">
            <span className="form-field__label">Telefono (opcional)</span>
            <input
              value={guestPhone}
              maxLength={40}
              placeholder="Opcional"
              onChange={(event) => setGuestPhone(event.target.value)}
            />
          </label>
        </div>
      )}
      <div className="modal__actions">
        <button type="button" className="button" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
        <button type="submit" className="button button--primary" disabled={busy}>
          {busy ? "Agregando..." : "Agregar jugador"}
        </button>
      </div>
    </form>
  );
}

export function ReservationDetailModal({
  row,
  onClose,
  onChanged,
}: {
  row: ReservationRow;
  onClose: () => void;
  onChanged: (row: ReservationRow) => void;
}) {
  const [current, setCurrent] = useState(row);
  const [proof, setProof] = useState("");
  const [busy, setBusy] = useState<"approve" | "complete" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [addPosition, setAddPosition] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    setCurrent(row);
    setAddPosition(null);
  }, [row]);

  const approved = current.payment_status === "approved";
  const canComplete = current.status === "reserved" || current.status === "occupied";
  const canCancel = current.status !== "cancelled" && current.status !== "completed";

  async function run(action: "approve" | "complete" | "cancel") {
    setBusy(action);
    setError(null);
    setSuccess(null);
    try {
      const updated =
        action === "approve"
          ? await approveReservationPayment(current.id, proof.trim() || null)
          : action === "cancel"
            ? await cancelReservation(current.id, reason.trim() || null)
            : await completeReservation(current.id);
      setCurrent(updated);
      onChanged(updated);
      setConfirmingCancel(false);
      setSuccess(
        action === "approve"
          ? "Pago aprobado. La reserva quedó reservada."
          : action === "cancel"
            ? "Reserva cancelada (soft cancel): se conserva el historial y se liberaron las PCs."
            : "Reserva finalizada."
      );
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal
      title="Detalle de reserva"
      subtitle={
        shortDate(current.date) + " · " + current.start_time + " - " + current.end_time
      }
      onClose={onClose}
      footer={
        <div className="modal__actions">
          {error ? (
            <span className="modal__hint modal__hint--error">{error}</span>
          ) : success ? (
            <span className="modal__hint modal__hint--ok">{success}</span>
          ) : (
            <span className="modal__hint">Escrituras locales · SQLite</span>
          )}
          {!approved ? (
            <button
              type="button"
              className="button button--primary"
              disabled={busy !== null}
              onClick={() => run("approve")}
            >
              {busy === "approve" ? "Aprobando..." : "Se aprobó el pago"}
            </button>
          ) : (
            <button type="button" className="button" disabled>
              Pago aprobado
            </button>
          )}
          <button
            type="button"
            className="button"
            disabled={!approved || !canComplete || busy !== null}
            onClick={() => run("complete")}
          >
            {busy === "complete" ? "Finalizando..." : "Finalizar"}
          </button>
          {canCancel && !confirmingCancel ? (
            <button
              type="button"
              className="button button--danger"
              disabled={busy !== null}
              onClick={() => {
                setError(null);
                setSuccess(null);
                setConfirmingCancel(true);
              }}
            >
              Cancelar reserva
            </button>
          ) : null}
          <button type="button" className="button" onClick={onClose}>
            Cerrar
          </button>
        </div>
      }
    >
      <ReservationDetail row={current} />
      <ReservationRoster row={current} onAddPlayer={setAddPosition} />
      {addPosition !== null ? (
        <AddPlayerForm
          reservationId={current.id}
          position={addPosition}
          onCancel={() => setAddPosition(null)}
          onAdded={(updated) => {
            setCurrent(updated);
            onChanged(updated);
            setAddPosition(null);
            setError(null);
            setSuccess("Jugador agregado. El precio se mantiene.");
          }}
        />
      ) : null}
      {confirmingCancel ? (
        <div className="callout callout--error cancel-confirm">
          <p className="panel__note">
            <strong>Cancelación suave (soft cancel).</strong> La reserva queda cancelada, se
            conserva el historial y la auditoría, y se liberan las PCs. No se cuenta en Cierres.
          </p>
          <label className="form-field form-field--compact">
            <span className="form-field__label">Motivo (opcional)</span>
            <input
              value={reason}
              maxLength={500}
              placeholder="Ej. el cliente avisó que no viene"
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <div className="modal__actions">
            <button
              type="button"
              className="button button--danger"
              disabled={busy !== null}
              onClick={() => run("cancel")}
            >
              {busy === "cancel" ? "Cancelando..." : "Confirmar cancelación"}
            </button>
            <button
              type="button"
              className="button"
              disabled={busy !== null}
              onClick={() => setConfirmingCancel(false)}
            >
              Volver
            </button>
          </div>
        </div>
      ) : null}
      {!approved ? (
        <label className="form-field form-field--compact">
          <span className="form-field__label">Referencia del comprobante (opcional)</span>
          <input
            value={proof}
            maxLength={200}
            placeholder="Ej. transferencia 1234"
            onChange={(event) => setProof(event.target.value)}
          />
        </label>
      ) : null}
    </Modal>
  );
}

function ReservationTable({
  rows,
  onSelect,
  onMessages,
}: {
  rows: ReservationRow[];
  onSelect: (row: ReservationRow) => void;
  onMessages: (row: ReservationRow) => void;
}) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>Horario</th>
            <th>Organizador</th>
            <th>Jugadores</th>
            <th>PCs</th>
            <th>Estado</th>
            <th>Pago</th>
            <th className="table__num">Total</th>
            <th>Acciones</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="table__row--clickable" onClick={() => onSelect(row)}>
              <td className="table__nowrap">{shortDate(row.date)}</td>
              <td className="table__nowrap">
                {row.start_time} - {row.end_time}
              </td>
              <td>
                <span className="table__primary">&#64;{row.organizer}</span>
                <span className="table__secondary">{row.organizer_name}</span>
              </td>
              <td>
                <span className="table__primary">{row.players.length}</span>
                <span className="table__secondary">
                  {row.players.length > 0 ? row.players.join(", ") : "sin jugadores"}
                </span>
              </td>
              <td className="table__nowrap">{row.boxes.join(", ") || "-"}</td>
              <td>
                <StatusBadge status={row.status} />
              </td>
              <td>
                <PaymentBadge status={row.payment_status} />
              </td>
              <td className="table__num table__nowrap">{money(row.total_price_ars)}</td>
              <td>
                <div className="row-actions">
                  <button
                    type="button"
                    className="button button--sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelect(row);
                    }}
                  >
                    Detalle
                  </button>
                  <button
                    type="button"
                    className="button button--sm"
                    onClick={(event) => {
                      event.stopPropagation();
                      onMessages(row);
                    }}
                  >
                    Mensajes
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReservationGroup({
  title,
  rows,
  emptyTitle,
  emptyHint,
  onSelect,
  onMessages,
}: {
  title: string;
  rows: ReservationRow[];
  emptyTitle: string;
  emptyHint: string;
  onSelect: (row: ReservationRow) => void;
  onMessages: (row: ReservationRow) => void;
}) {
  return (
    <section className="reservation-group">
      <h3 className="reservation-group__title">{title}</h3>
      {rows.length === 0 ? (
        <EmptyState title={emptyTitle} hint={emptyHint} />
      ) : (
        <ReservationTable rows={rows} onSelect={onSelect} onMessages={onMessages} />
      )}
    </section>
  );
}

export function Reservations({
  date,
  onToday,
}: {
  date: string;
  onToday?: () => void;
}) {
  const [refreshToken, setRefreshToken] = useState(0);
  const [selected, setSelected] = useState<ReservationRow | null>(null);
  const [messagesRow, setMessagesRow] = useState<ReservationRow | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const grouped = date === todayISO();
  const dataTick = useDataVersion(selected !== null || messagesRow !== null || newOpen);
  const { data, loading, error } = useApi(
    () => (grouped ? fetchReservationsRange(HISTORY_FROM, FUTURE_TO) : fetchReservations(date)),
    [date, refreshToken, dataTick]
  );
  const rows = data ?? [];
  const buckets = grouped ? bucketReservations(rows, todayISO()) : null;

  useEffect(() => {
    setNotice(null);
  }, [date]);

  function refresh() {
    setRefreshToken((token) => token + 1);
  }

  function handleChanged(updated: ReservationRow) {
    setSelected(updated);
    refresh();
  }

  function handleCreated(created: ReservationRow) {
    setNewOpen(false);
    setSelected(created);
    refresh();
    const today = todayISO();
    if (date === today) {
      const visible = created.date >= today && created.date <= addDaysISO(today, 7);
      setNotice(
        visible
          ? `Reserva creada: ${shortDate(created.date)} ${created.start_time} - ${created.end_time}.`
          : `Reserva creada para ${shortDate(created.date)} ${created.start_time} - ${created.end_time}. Quedó fuera de las fechas visibles; usá el selector de fecha para verla.`
      );
      return;
    }
    setNotice(
      created.date === date
        ? `Reserva creada: ${shortDate(created.date)} ${created.start_time} - ${created.end_time}.`
        : `Reserva creada para ${shortDate(created.date)} ${created.start_time} - ${created.end_time}. Cambiá la fecha para verla en la lista.`
    );
  }

  const subtitle = grouped
    ? "Hoy, mañana y próxima semana · " + rows.length + " registros (incluye canceladas)"
    : shortDate(date) + " · vista de una fecha · " + rows.length + " registros";

  return (
    <Fragment>
      <Panel
        title="Reservas"
        subtitle={subtitle}
        actions={
          <button
            type="button"
            className="button button--primary"
            onClick={() => setNewOpen(true)}
            aria-label="Nueva reserva local"
          >
            <span className="button__plus" aria-hidden="true">
              +
            </span>
            Nueva reserva
          </button>
        }
      >
        {notice ? <div className="callout callout--success">{notice}</div> : null}
        {!grouped && onToday ? (
          <div className="reservation-single__return">
            <button type="button" className="button button--sm" onClick={onToday}>
              Ver vista por grupos (hoy)
            </button>
          </div>
        ) : null}
        <FetchState loading={loading} error={error} />
        {!loading && !error ? (
          grouped && buckets ? (
            <div className="reservation-groups">
              <ReservationGroup
                title="Hoy"
                rows={buckets.today}
                emptyTitle="Sin reservas para hoy"
                emptyHint="Creá una reserva local con el botón de arriba."
                onSelect={setSelected}
                onMessages={setMessagesRow}
              />
              <ReservationGroup
                title="Mañana"
                rows={buckets.tomorrow}
                emptyTitle="Sin reservas para mañana"
                emptyHint="Las reservas de mañana aparecerán acá."
                onSelect={setSelected}
                onMessages={setMessagesRow}
              />
              <ReservationGroup
                title="Próxima semana"
                rows={buckets.nextWeek}
                emptyTitle="Sin reservas para la próxima semana"
                emptyHint="Se muestran los próximos 7 días."
                onSelect={setSelected}
                onMessages={setMessagesRow}
              />
              {buckets.past.length > 0 ? (
                <details className="reservation-collapse">
                  <summary>Anteriores ({buckets.past.length})</summary>
                  <ReservationTable
                    rows={buckets.past}
                    onSelect={setSelected}
                    onMessages={setMessagesRow}
                  />
                </details>
              ) : null}
              {buckets.beyond.length > 0 ? (
                <details className="reservation-collapse">
                  <summary>Más adelante ({buckets.beyond.length})</summary>
                  <ReservationTable
                    rows={buckets.beyond}
                    onSelect={setSelected}
                    onMessages={setMessagesRow}
                  />
                </details>
              ) : null}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              title="No hay reservas para esta fecha"
              hint="Probá con otro día o creá una reserva local con el botón de arriba."
            />
          ) : (
            <ReservationTable
              rows={rows}
              onSelect={setSelected}
              onMessages={setMessagesRow}
            />
          )
        ) : null}
      </Panel>
      {selected ? (
        <ReservationDetailModal
          row={selected}
          onClose={() => setSelected(null)}
          onChanged={handleChanged}
        />
      ) : null}

      {messagesRow ? (
        <ReservationMessagesModal
          row={messagesRow}
          onClose={() => setMessagesRow(null)}
        />
      ) : null}

      {newOpen ? (
        <ReservationForm
          date={date}
          onClose={() => setNewOpen(false)}
          onCreated={handleCreated}
        />
      ) : null}
    </Fragment>
  );
}
