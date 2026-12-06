"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  setAttendanceAction,
  type AttendanceState,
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
        no tienen asistencia.
      </p>
    </section>
  );
}