"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  leaveReservationAction,
  setAttendanceAction,
  type AttendanceState,
  type LeaveState,
} from "@/app/cuenta/reservas/actions";
import type { UserReservation } from "@/lib/db/queries";

const STATUS_LABELS: Record<UserReservation["status"], string> = {
  pending_payment: "Pendiente de pago",
  reserved: "Reservada",
  occupied: "Ocupada",
  completed: "Completada",
  cancelled: "Cancelada",
};

const PAYMENT_STATUS_LABELS: Record<UserReservation["paymentStatus"], string> = {
  pending: "Pago pendiente",
  approved: "Pago aprobado",
  rejected: "Pago rechazado",
  expired: "Pago vencido",
  refunded: "Reintegrado",
  partially_refunded: "Reintegro parcial",
};

const reservationDateFormatter = new Intl.DateTimeFormat("es-AR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function formatReservationDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return reservationDateFormatter.format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function formatPrice(amount: number) {
  return "$" + new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(amount);
}

function formatEndDate(reservation: UserReservation) {
  if (reservation.endDate === reservation.date) return "";
  return " - hasta " + formatReservationDate(reservation.endDate);
}

const attendanceInitialState: AttendanceState = {};
const leaveInitialState: LeaveState = {};

// The same button confirms and un-confirms: tapping "Confirmado" returns the
// row to "Confirmo que voy". It is only rendered for the viewer's own row.
function AttendanceToggle({
  reservationId,
  status,
}: {
  reservationId: string;
  status: "pending" | "confirmed";
}) {
  const [state, formAction, pending] = useActionState(
    setAttendanceAction,
    attendanceInitialState
  );
  const isConfirmed = status === "confirmed";
  const nextState = isConfirmed ? "pending" : "confirmed";
  const label = pending
    ? "Guardando..."
    : isConfirmed
      ? "Confirmado \u2713"
      : "Confirmo que voy";
  const hint = isConfirmed
    ? "Tocá para volver a pendiente"
    : "Tocá para confirmar tu asistencia";

  return (
    <form action={formAction} className="attendance-form">
      <input type="hidden" name="reservationId" value={reservationId} />
      <input type="hidden" name="state" value={nextState} />
      <button
        className={
          "attendance-button " +
          (isConfirmed ? "attendance-button--confirmed" : "attendance-button--active")
        }
        type="submit"
        disabled={pending}
        title={hint}
        aria-label={hint}
        aria-pressed={isConfirmed}
      >
        {label}
      </button>
      {state.error && (
        <span className="attendance-error" role="alert">{state.error}</span>
      )}
    </form>
  );
}

// "No es mi team" is destructive, so it asks for one inline confirmation before
// submitting. Success makes the reservation disappear on the next render because
// the action revalidates and the player row is gone.
function LeaveTeamButton({ reservationId }: { reservationId: string }) {
  const [state, formAction, pending] = useActionState(leaveReservationAction, leaveInitialState);
  const [confirming, setConfirming] = useState(false);

  if (state.ok) {
    return (
      <p className="leave-notice" role="status">
        {state.success}
      </p>
    );
  }

  return (
    <div className="leave-action">
      {state.error ? (
        <p className="leave-error" role="alert">
          {state.error}
        </p>
      ) : null}
      {confirming ? (
        <form action={formAction} className="leave-confirm">
          <input type="hidden" name="reservationId" value={reservationId} />
          <span className="leave-confirm__text">
            ¿Salir del team? El organizador buscará un reemplazo y la PC sigue paga.
          </span>
          <div className="leave-confirm__buttons">
            <button className="leave-button leave-button--danger" type="submit" disabled={pending}>
              {pending ? "Saliendo..." : "Sí, salir"}
            </button>
            <button
              className="leave-button"
              type="button"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <button className="leave-button" type="button" onClick={() => setConfirming(true)}>
          No es mi team
        </button>
      )}
    </div>
  );
}

type AccountReservationsProps = {
  profileId: string;
  reservations: UserReservation[];
  onNewReservation?: () => void;
};

export default function AccountReservations({
  profileId,
  reservations,
  onNewReservation,
}: AccountReservationsProps) {
  const newReservationAction = onNewReservation ? (
    <button className="button button--primary" type="button" onClick={onNewReservation}>
      Nueva reserva <span aria-hidden="true">↗</span>
    </button>
  ) : (
    <Link className="button button--primary" href="/#reservas">
      Nueva reserva <span aria-hidden="true">↗</span>
    </Link>
  );

  return (
    <section className="account-content reservations-content">
      <p className="eyebrow"><span className="status-dot" /> TUS TURNOS</p>
      <h1>Mis <span>reservas</span>.</h1>
      <p className="account-intro">
        Estas son las reservas en las que participás como organizador o invitado.
      </p>

      {reservations.length === 0 ? (
        <div className="reservations-empty">
          <p>
            Todavía no tenés reservas registradas. Por ahora el formulario de reservas es una
            demostración y el administrador es quien crea las reservas reales.
          </p>
          {newReservationAction}
        </div>
      ) : (
        <>
          {newReservationAction}
          <div className="reservations-list">
            {reservations.map((reservation) => (
              <article className="reservation-card" key={reservation.id}>
                <header className="reservation-card__header">
                  <div>
                    <h2>{formatReservationDate(reservation.date)}</h2>
                    <p className="reservation-card__time">
                      {reservation.startTime}{"\u2013"}{reservation.endTime}
                      {formatEndDate(reservation)}
                    </p>
                  </div>
                  <span className={"reservation-role reservation-role--" + reservation.viewerRole}>
                    {reservation.viewerRole === "organizer" ? "Organizador" : "Invitado"}
                  </span>
                </header>

                <div className="reservation-card__status">
                  <span className={"reservation-status reservation-status--" + reservation.status}>
                    {STATUS_LABELS[reservation.status]}
                  </span>
                  <span className={"reservation-payment reservation-payment--" + reservation.paymentStatus}>
                    {PAYMENT_STATUS_LABELS[reservation.paymentStatus]}
                  </span>
                </div>

                {reservation.contiguityWarning ? (
                  <p className="reservation-contiguity-warning" role="status">
                    {reservation.contiguityWarning}
                  </p>
                ) : null}

                {reservation.viewerRole === "organizer" && reservation.events.length > 0 ? (
                  <div className="reservation-notices">
                    {reservation.events.map((event) => (
                      <p className="reservation-notice" role="status" key={event.id}>
                        {event.message}
                      </p>
                    ))}
                  </div>
                ) : null}

                <div className="reservation-boxes">
                  <span className="reservation-card__label">Boxes asignados</span>
                  <p>
                    {reservation.boxes.length > 0
                      ? reservation.boxes.map((box) => box.side + box.number).join(", ")
                      : "Sin boxes asignados"}
                  </p>
                </div>

                <div className="reservation-players">
                  <span className="reservation-card__label">
                    {reservation.players.length}{" "}
                    {reservation.players.length === 1 ? "jugador" : "jugadores"}
                  </span>
                  <ul>
                    {reservation.players.map((player) => {
                      const isSelf = !player.isGuest && player.profileId === profileId;
                      const canSeeStatus =
                        reservation.viewerRole === "organizer" || isSelf;
                      const canToggle = isSelf && !player.isOrganizer && !player.isGuest;
                      const playerKey = player.profileId ?? ("guest-" + player.position);

                      return (
                        <li className="reservation-player" key={playerKey}>
                          <span className="reservation-player__name">
                            {player.username}
                            {player.isOrganizer && (
                              <span className="reservation-player__organizer"> (organizador)</span>
                            )}
                            {player.isGuest && (
                              <span className="reservation-player__guest"> (invitado)</span>
                            )}
                          </span>
                          {player.isGuest ? null : canSeeStatus ? (
                            <span className="reservation-player__attendance">
                              {canToggle ? (
                                <AttendanceToggle
                                  reservationId={reservation.id}
                                  status={player.attendanceStatus}
                                />
                              ) : (
                                <span className={"attendance-pill attendance-pill--" + player.attendanceStatus}>
                                  {player.attendanceStatus === "confirmed"
                                    ? player.isOrganizer
                                      ? "Confirmado (organizador)"
                                      : "Confirmado"
                                    : "Pendiente"}
                                </span>
                              )}
                            </span>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>

                {reservation.viewerRole === "organizer" && reservation.emptySlots > 0 ? (
                  <p className="reservation-empty-slot" role="status">
                    {reservation.emptySlots === 1
                      ? "Falta un jugador"
                      : "Faltan " + reservation.emptySlots + " jugadores"}
                  </p>
                ) : null}

                {reservation.canLeave ? (
                  <div className="reservation-leave">
                    <LeaveTeamButton reservationId={reservation.id} />
                  </div>
                ) : null}

                <div className="reservation-card__footer">
                  <span className="reservation-card__label">Total</span>
                  <p className="reservation-total">{formatPrice(reservation.totalPriceArs)}</p>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      <p className="reservations-note">
        Solo podés cambiar tu propia asistencia: tocá &ldquo;Confirmado&rdquo; para volver a
        pendiente. El organizador figura confirmado automáticamente y los invitados sin cuenta
        no tienen asistencia. Si te invitaron y no es tu team, podés salir antes del inicio: la
        PC sigue paga y el organizador busca un reemplazo.
      </p>
    </section>
  );
}